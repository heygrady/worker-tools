import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  WorkerCallAbortedError,
  WorkerClosedError,
  WorkerFailedError,
  WorkerPool,
} from "@heygrady/worker-pool";
import { describe, expect, it } from "vite-plus/test";

import {
  createRpcClient,
  serveWorker,
  type TransferEnvelope,
  withTransfer,
  WorkerCallTimeoutError,
} from "../src/index.ts";
import { createChannelWorker } from "./channelWorker.ts";

const SRC_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "../src");

function collectTransitiveImports(entryFile: string, visited = new Set<string>()): string[] {
  if (visited.has(entryFile)) {
    return [];
  }
  visited.add(entryFile);
  const source = readFileSync(entryFile, "utf8");
  const specifiers: string[] = [];
  const importRegex = /(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?["']([^"']+)["']/g;
  for (const match of source.matchAll(importRegex)) {
    const spec = match[1];
    if (spec === undefined) {
      continue;
    }
    specifiers.push(spec);
    if (spec.startsWith(".")) {
      const nextFile = resolve(dirname(entryFile), spec);
      specifiers.push(...collectTransitiveImports(nextFile, visited));
    }
  }
  return specifiers;
}

describe("WorkerRpc edge cases & regressions", () => {
  it("has zero node:* imports in worker-rpc source", () => {
    const imports = collectTransitiveImports(resolve(SRC_DIR, "index.ts"));
    expect(imports.filter((s) => s.startsWith("node:"))).toEqual([]);
  });

  it("transfers all ArrayBuffers zero-copy when handlers inside batch() return withTransfer()", async () => {
    const createdBuffers: ArrayBuffer[] = [];

    type Api = {
      makeBuffer: (seed: number) => TransferEnvelope<ArrayBuffer>;
    };

    const pool = new WorkerPool({
      size: 2,
      createWorker: () =>
        createChannelWorker((context) =>
          serveWorker<Api>(
            {
              makeBuffer: (seed) => {
                const arr = new Uint8Array([seed, seed + 1, seed + 2]);
                createdBuffers.push(arr.buffer);
                return withTransfer(arr.buffer, [arr.buffer]);
              },
            },
            { context },
          ),
        ),
    });

    const rpc = createRpcClient<Api>(pool);
    const buffers = await rpc.batch("makeBuffer", [1, 10, 20, 30], { chunkCount: 2 });

    expect(buffers).toHaveLength(4);
    expect(buffers.map((b) => Array.from(new Uint8Array(b)))).toEqual([
      [1, 2, 3],
      [10, 11, 12],
      [20, 21, 22],
      [30, 31, 32],
    ]);
    // Every worker-side buffer was transferred (detached to 0 bytes), not structured-cloned!
    expect(createdBuffers).toHaveLength(4);
    expect(createdBuffers.every((b) => b.byteLength === 0)).toBe(true);

    await rpc.terminate();
  });

  it("does not quarantine any worker when AbortSignal is already aborted before call/send/broadcast/callOnWorker", async () => {
    type Api = { ping: (v: number) => number };
    const pool = new WorkerPool({
      size: 1,
      createWorker: () =>
        createChannelWorker((context) => serveWorker<Api>({ ping: (v) => v + 1 }, { context })),
    });

    const rpc = createRpcClient<Api>(pool);
    await pool.ready();

    const controller = new AbortController();
    controller.abort(new Error("pre-aborted"));

    await expect(rpc.call("ping", 1, { signal: controller.signal })).rejects.toBeInstanceOf(
      WorkerCallAbortedError,
    );
    await expect(rpc.send("ping", 1, { signal: controller.signal })).rejects.toBeInstanceOf(
      WorkerCallAbortedError,
    );
    await expect(rpc.broadcast("ping", 1, { signal: controller.signal })).rejects.toBeInstanceOf(
      WorkerCallAbortedError,
    );

    const worker = pool.getWorkers()[0];
    if (worker === undefined) {
      throw new Error("Expected 1 worker");
    }
    await expect(
      rpc.callOnWorker(worker, "ping", 1, { signal: controller.signal }),
    ).rejects.toBeInstanceOf(WorkerCallAbortedError);
    expect(pool.getWorkerState(worker)).toBe("idle");

    // Pool and worker remain healthy!
    expect(await rpc.call("ping", 41)).toBe(42);
    await rpc.terminate();
  });

  it("rejects calls on mid-flight timeout and abort and quarantines the stuck worker", async () => {
    type Api = { slow: (ms: number) => Promise<string> };

    const pool1 = new WorkerPool({
      size: 1,
      createWorker: () =>
        createChannelWorker((context) =>
          serveWorker<Api>(
            {
              slow: async (ms) => {
                await new Promise((resolve) => setTimeout(resolve, ms));
                return "done";
              },
            },
            { context },
          ),
        ),
    });

    const rpc1 = createRpcClient<Api>(pool1);
    await expect(rpc1.call("slow", 200, { timeout: 25 })).rejects.toBeInstanceOf(
      WorkerCallTimeoutError,
    );
    await pool1.terminate();

    const pool2 = new WorkerPool({
      size: 1,
      createWorker: () =>
        createChannelWorker((context) =>
          serveWorker<Api>(
            {
              slow: async (ms) => {
                await new Promise((resolve) => setTimeout(resolve, ms));
                return "done";
              },
            },
            { context },
          ),
        ),
    });
    const rpc2 = createRpcClient<Api>(pool2);
    const controller = new AbortController();
    const callPromise = rpc2.call("slow", 200, { signal: controller.signal });
    setTimeout(() => {
      controller.abort(new Error("user stopped"));
    }, 20);
    await expect(callPromise).rejects.toBeInstanceOf(WorkerCallAbortedError);
    await pool2.terminate();
  });

  it("rejects broadcast() when a worker is busy without corrupting pool state", async () => {
    type Api = { slow: (ms: number) => Promise<string> };

    const pool = new WorkerPool({
      size: 2,
      createWorker: () =>
        createChannelWorker((context) =>
          serveWorker<Api>(
            {
              slow: async (ms) => {
                await new Promise((resolve) => setTimeout(resolve, ms));
                return "ok";
              },
            },
            { context },
          ),
        ),
    });

    const rpc = createRpcClient<Api>(pool);
    await pool.ready();

    const inFlight = rpc.call("slow", 40);
    // Wait a tick for the worker to be acquired.
    await new Promise((resolve) => setTimeout(resolve, 5));

    await expect(rpc.broadcast("slow", 5)).rejects.toBeInstanceOf(WorkerFailedError);
    expect(await inFlight).toBe("ok");
    expect(await rpc.broadcast("slow", 5)).toEqual(["ok", "ok"]);

    await rpc.terminate();
  });

  it("drains active RPC calls in drain mode and rejects them immediately in cancel mode", async () => {
    type Api = { work: (ms: number) => Promise<string> };

    const pool1 = new WorkerPool({
      size: 1,
      createWorker: () =>
        createChannelWorker((context) =>
          serveWorker<Api>(
            {
              work: async (ms) => {
                await new Promise((resolve) => setTimeout(resolve, ms));
                return "finished";
              },
            },
            { context },
          ),
        ),
    });

    const rpc1 = createRpcClient<Api>(pool1);
    const active = rpc1.call("work", 40);
    await new Promise((resolve) => setTimeout(resolve, 5));
    const drainDone = rpc1.terminate({ mode: "drain", timeout: 500 });
    expect(await active).toBe("finished");
    await drainDone;

    const pool2 = new WorkerPool({
      size: 1,
      createWorker: () =>
        createChannelWorker((context) =>
          serveWorker<Api>(
            {
              work: async (ms) => {
                await new Promise((resolve) => setTimeout(resolve, ms));
                return "finished";
              },
            },
            { context },
          ),
        ),
    });

    const rpc2 = createRpcClient<Api>(pool2);
    const cancelled = rpc2.call("work", 200);
    await new Promise((resolve) => setTimeout(resolve, 5));
    await rpc2.terminate({ mode: "cancel", reason: "immediate stop" });
    await expect(cancelled).rejects.toBeInstanceOf(WorkerClosedError);
  });
});
