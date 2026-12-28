import {
  CompatErrorEvent,
  CompatMessageEvent,
  type WorkerEventType,
  type WorkerLike,
} from "@heygrady/worker-shim";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  WORKER_READY,
  WorkerCallAbortedError,
  WorkerClosedError,
  WorkerFailedError,
  WorkerPool,
  WorkerStartupTimeoutError,
} from "../src/index.ts";

class FakeWorker implements WorkerLike {
  public terminated = false;
  public readonly sent: unknown[] = [];
  private readonly listeners = new Map<WorkerEventType, Set<(event: unknown) => void>>();

  public postMessage(message: unknown): void {
    this.sent.push(message);
  }

  public terminate(): void {
    this.terminated = true;
  }

  public addEventListener(type: WorkerEventType, listener: (event: unknown) => void): void {
    const set = this.listeners.get(type) ?? new Set();
    set.add(listener);
    this.listeners.set(type, set);
  }

  public removeEventListener(type: WorkerEventType, listener: (event: unknown) => void): void {
    this.listeners.get(type)?.delete(listener);
  }

  public emit(type: WorkerEventType, event: unknown): void {
    for (const listener of this.listeners.get(type) ?? []) {
      listener(event);
    }
  }

  public emitReady(): void {
    this.emit("message", new CompatMessageEvent({ type: WORKER_READY, payload: null }));
  }
}

describe("WorkerPool", () => {
  it("waits for WORKER_READY handshake before resolving ready()", async () => {
    const workers: FakeWorker[] = [];
    const pool = new WorkerPool({
      size: 2,
      createWorker: () => {
        const w = new FakeWorker();
        workers.push(w);
        return w;
      },
    });

    let isReady = false;
    const ready = pool.ready().then(() => {
      isReady = true;
    });

    const firstWorker = workers[0];
    const secondWorker = workers[1];
    if (firstWorker === undefined || secondWorker === undefined) {
      throw new Error("Expected 2 workers");
    }

    await Promise.resolve();
    expect(isReady).toBe(false);
    expect(pool.getWorkerState(firstWorker)).toBe("starting");

    firstWorker.emitReady();
    await Promise.resolve();
    expect(isReady).toBe(false);
    expect(pool.getWorkerState(firstWorker)).toBe("idle");

    secondWorker.emitReady();
    await ready;
    expect(isReady).toBe(true);
    await pool.terminate();
  });

  it("rejects ready() with WorkerStartupTimeoutError when workers never report ready", async () => {
    const workers: FakeWorker[] = [];
    const pool = new WorkerPool({
      size: 1,
      startupTimeoutMs: 30,
      createWorker: () => {
        const w = new FakeWorker();
        workers.push(w);
        return w;
      },
    });

    await expect(pool.ready()).rejects.toBeInstanceOf(WorkerStartupTimeoutError);
    expect(workers[0]?.terminated).toBe(true);
  });

  it("supports acquire, release, reserve, and run with waitForReady: false", async () => {
    const pool = new WorkerPool({
      size: 1,
      waitForReady: false,
      createWorker: () => new FakeWorker(),
    });

    const value = await pool.run((worker) => {
      expect(pool.getWorkerState(worker)).toBe("busy");
      return 42;
    });
    expect(value).toBe(42);
    expect(pool.getAvailableWorkers()).toHaveLength(1);

    const w = await pool.acquire();
    pool.release(w);
    pool.reserve(w);
    expect(pool.getWorkerState(w)).toBe("busy");
    pool.release(w);
    expect(pool.getWorkerState(w)).toBe("idle");

    await pool.terminate();
  });

  it("aborts waiting acquire() cleanly via AbortSignal", async () => {
    const pool = new WorkerPool({
      size: 1,
      waitForReady: false,
      createWorker: () => new FakeWorker(),
    });

    const w = await pool.acquire();
    const controller = new AbortController();
    const pending = pool.acquire({ signal: controller.signal });
    expect(pool.pendingAcquisitions).toBe(1);

    controller.abort(new Error("cancelled"));
    await expect(pending).rejects.toBeInstanceOf(WorkerCallAbortedError);
    expect(pool.pendingAcquisitions).toBe(0);

    pool.release(w);
    await pool.terminate();
  });

  it("schedules waiters fairly by owner holding the fewest workers", async () => {
    const pool = new WorkerPool({
      size: 2,
      waitForReady: false,
      createWorker: () => new FakeWorker(),
    });

    const ownerA = { name: "A" };
    const ownerB = { name: "B" };
    const order: string[] = [];

    const first = await pool.acquire({ owner: ownerA });
    const heldByA = await pool.acquire({ owner: ownerA });
    const waiterA2 = pool.acquire({ owner: ownerA }).then((worker) => {
      order.push("A2");
      return worker;
    });
    const waiterB1 = pool.acquire({ owner: ownerB }).then((worker) => {
      order.push("B1");
      return worker;
    });

    // Releasing first leaves ownerA holding 1 and ownerB holding 0, so B1 goes first.
    pool.release(first);
    const second = await waiterB1;
    pool.release(second);
    const third = await waiterA2;
    pool.release(third);
    pool.release(heldByA);

    expect(order).toEqual(["B1", "A2"]);
    await pool.terminate();
  });

  it("quarantines a crashed worker, notifies failure listeners, and rejects waiters", async () => {
    const workers: FakeWorker[] = [];
    const pool = new WorkerPool({
      size: 1,
      waitForReady: false,
      createWorker: () => {
        const w = new FakeWorker();
        workers.push(w);
        return w;
      },
    });

    const onFailure = vi.fn<(worker: WorkerLike | undefined, error: Error) => void>();
    pool.addFailureListener(onFailure);

    const w = await pool.acquire();
    const waiter = pool.acquire();

    workers[0]?.emit("error", new CompatErrorEvent(new Error("worker exploded")));

    await expect(waiter).rejects.toBeInstanceOf(WorkerFailedError);
    expect(onFailure).toHaveBeenCalledTimes(1);
    expect(pool.getWorkerState(w)).toBe("closed");
    await pool.terminate();
  });

  it("drains active work before closing in drain mode", async () => {
    const workers: FakeWorker[] = [];
    const pool = new WorkerPool({
      size: 1,
      waitForReady: false,
      createWorker: () => {
        const w = new FakeWorker();
        workers.push(w);
        return w;
      },
    });

    const w = await pool.acquire();
    let terminated = false;
    const drainPromise = pool.terminate({ mode: "drain", timeout: 500 }).then(() => {
      terminated = true;
    });

    const firstWorker = workers[0];
    if (firstWorker === undefined) {
      throw new Error("Expected 1 worker");
    }

    await Promise.resolve();
    expect(terminated).toBe(false);
    expect(firstWorker.terminated).toBe(false);

    pool.release(w);
    await drainPromise;
    expect(terminated).toBe(true);
    expect(firstWorker.terminated).toBe(true);
  });

  it("excludes the released worker when counting held workers for fair scheduling", async () => {
    const pool = new WorkerPool({
      size: 2,
      waitForReady: false,
      createWorker: () => new FakeWorker(),
    });
    const slow = { name: "slow" };
    const quick = { name: "quick" };

    const w1 = await pool.acquire({ owner: slow });
    const w2 = await pool.acquire({ owner: slow });
    const granted: string[] = [];

    const pSlow = pool.acquire({ owner: slow }).then((w) => {
      granted.push("slow");
      return w;
    });
    const pQuick1 = pool.acquire({ owner: quick }).then((w) => {
      granted.push("quick");
      return w;
    });
    const pQuick2 = pool.acquire({ owner: quick }).then((w) => {
      granted.push("quick");
      return w;
    });

    // Release w1: slow holds 1, quick holds 0 -> quick gets w1 (now slow=1, quick=1).
    pool.release(w1);
    const qw1 = await pQuick1;
    // Release w2: slow drops to 0, quick holds 1 -> slow gets w2 (not quick!).
    pool.release(w2);
    const sw = await pSlow;

    expect(granted).toEqual(["quick", "slow"]);
    pool.release(qw1);
    const qw2 = await pQuick2;
    pool.release(sw);
    pool.release(qw2);
    await pool.terminate();
  });

  it("rejects waiters immediately in cancel mode", async () => {
    const pool = new WorkerPool({
      size: 1,
      waitForReady: false,
      createWorker: () => new FakeWorker(),
    });

    await pool.acquire();
    const waiter = pool.acquire();

    await pool.terminate({ mode: "cancel", reason: "shutting down" });
    await expect(waiter).rejects.toBeInstanceOf(WorkerClosedError);
  });
});
