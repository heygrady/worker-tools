import { CompatErrorEvent, type WorkerEventType, type WorkerLike } from "@heygrady/worker-shim";
import { describe, expect, it, vi } from "vite-plus/test";

import { WorkerCallAbortedError, WorkerClosedError, WorkerPool } from "../src/index.ts";

class FakeWorker implements WorkerLike {
  public terminated = false;
  public readonly listeners = new Map<WorkerEventType, Set<(event: unknown) => void>>();

  public postMessage(): void {
    // noop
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

  public listenerCount(): number {
    let total = 0;
    for (const set of this.listeners.values()) {
      total += set.size;
    }
    return total;
  }
}

describe("WorkerPool edge cases", () => {
  it("does not quarantine any worker when acquire() receives a pre-aborted signal", async () => {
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

    const controller = new AbortController();
    controller.abort(new Error("already aborted"));

    await expect(pool.acquire({ signal: controller.signal })).rejects.toBeInstanceOf(
      WorkerCallAbortedError,
    );

    const w = workers[0];
    if (w === undefined) {
      throw new Error("Expected 1 worker");
    }
    expect(pool.getWorkerState(w)).toBe("idle");
    expect(w.terminated).toBe(false);

    // Pool remains completely healthy for subsequent acquisitions.
    const acquired = await pool.acquire();
    expect(acquired).toBe(w);
    pool.release(acquired);
    await pool.terminate();
  });

  it("makes quarantine() idempotent and cleans up all worker listeners", async () => {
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
    pool.quarantine(w, new Error("first crash"));
    pool.quarantine(w, new Error("duplicate crash"));

    await pool.terminate();
    expect(onFailure).toHaveBeenCalledTimes(1);
    expect(workers[0]?.listenerCount()).toBe(0);
    expect(workers[0]?.terminated).toBe(true);
  });

  it("resolves drain promptly when a worker crashes during drain", async () => {
    const workers: FakeWorker[] = [];
    const pool = new WorkerPool({
      size: 2,
      waitForReady: false,
      createWorker: () => {
        const w = new FakeWorker();
        workers.push(w);
        return w;
      },
    });

    await pool.acquire();
    await pool.acquire();

    const start = Date.now();
    const drainPromise = pool.terminate({ mode: "drain", timeout: 5_000 });
    workers[0]?.emit("error", new CompatErrorEvent(new Error("crash during drain")));

    await drainPromise;
    expect(Date.now() - start).toBeLessThan(1_000);
    expect(workers[0]?.terminated).toBe(true);
    expect(workers[1]?.terminated).toBe(true);
  });

  it("forces shutdown after drain timeout when a worker never releases", async () => {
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

    await pool.acquire();
    const waiter = pool.acquire();

    await pool.terminate({ mode: "drain", timeout: 25 });
    await expect(waiter).rejects.toBeInstanceOf(WorkerClosedError);
    expect(workers[0]?.terminated).toBe(true);
  });

  it("cancels cleanly while still starting and rejects ready()", async () => {
    const workers: FakeWorker[] = [];
    const pool = new WorkerPool({
      size: 1,
      startupTimeoutMs: 5_000,
      createWorker: () => {
        const w = new FakeWorker();
        workers.push(w);
        return w;
      },
    });

    const ready = pool.ready();
    await pool.terminate({ mode: "cancel", reason: "aborted startup" });
    await expect(ready).rejects.toBeInstanceOf(WorkerClosedError);
    expect(workers[0]?.terminated).toBe(true);
    expect(workers[0]?.listenerCount()).toBe(0);
  });
});
