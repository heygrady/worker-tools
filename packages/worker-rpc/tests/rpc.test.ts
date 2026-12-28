import { WorkerPool } from "@heygrady/worker-pool";
import { createInlineWorker } from "@heygrady/worker-shim/node";
import { describe, expect, it } from "vite-plus/test";

import {
  createRpcClient,
  isTransferEnvelope,
  serveWorker,
  type TransferEnvelope,
  unwrapTransfer,
  withTransfer,
  WorkerProtocolError,
} from "../src/index.ts";
import { createChannelWorker } from "./channelWorker.ts";

describe("transfer envelope", () => {
  it("brands envelopes with a Symbol so plain objects with { payload } never collide", () => {
    const plainObject = { payload: "hello" };
    expect(isTransferEnvelope(plainObject)).toBe(false);
    expect(unwrapTransfer(plainObject)).toEqual({ payload: plainObject, transfer: [] });

    const buffer = new ArrayBuffer(8);
    const envelope = withTransfer(buffer, [buffer]);
    expect(isTransferEnvelope(envelope)).toBe(true);
    expect(unwrapTransfer(envelope)).toEqual({ payload: buffer, transfer: [buffer] });
  });
});

describe("WorkerRpc + WorkerRpcServer", () => {
  it("supports typed call, send, map, callOnWorker, broadcast, and plain { payload } objects", async () => {
    const receivedSends: unknown[] = [];

    type Api = {
      add: (input: { a: number; b: number }) => number;
      echoPayload: (input: { payload: string }) => { payload: string };
      log: (msg: string) => void;
      double: (n: number) => number;
    };

    const pool = new WorkerPool({
      size: 2,
      createWorker: () =>
        createChannelWorker((context) =>
          serveWorker<Api>(
            {
              add: ({ a, b }) => a + b,
              echoPayload: (input) => input,
              log: (msg) => {
                receivedSends.push(msg);
              },
              double: (n) => n * 2,
            },
            { context },
          ),
        ),
    });

    const rpc = createRpcClient<Api>(pool);
    expect(await rpc.call("add", { a: 2, b: 3 })).toBe(5);
    expect(await rpc.call("echoPayload", { payload: "kept-intact" })).toEqual({
      payload: "kept-intact",
    });

    await rpc.send("log", "hello");
    expect(await rpc.map("double", [1, 2, 3, 4])).toEqual([2, 4, 6, 8]);
    expect(await rpc.broadcast("double", 7)).toEqual([14, 14]);

    const firstWorker = pool.getWorkers()[0];
    if (firstWorker === undefined) {
      throw new Error("Expected at least 1 worker");
    }
    expect(await rpc.callOnWorker(firstWorker, "double", 21)).toBe(42);

    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(receivedSends).toEqual(["hello"]);

    await rpc.terminate();
  });

  it("transfers ArrayBuffers zero-copy in both directions (detaching sender buffer)", async () => {
    type Api = {
      incrementBytes: (buf: ArrayBuffer) => TransferEnvelope<ArrayBuffer>;
    };

    const pool = new WorkerPool({
      size: 1,
      createWorker: () =>
        createChannelWorker((context) =>
          serveWorker<Api>(
            {
              incrementBytes: (buf) => {
                const view = new Uint8Array(buf);
                for (let i = 0; i < view.length; i += 1) {
                  view[i] = (view[i] ?? 0) + 1;
                }
                return withTransfer(buf, [buf]);
              },
            },
            { context },
          ),
        ),
    });

    const rpc = createRpcClient<Api>(pool);
    const rawBuffer = new Uint8Array([1, 2, 3, 4]).buffer;

    const output = await rpc.call("incrementBytes", rawBuffer, { transfer: [rawBuffer] });
    expect(rawBuffer.byteLength).toBe(0);
    expect(Array.from(new Uint8Array(output))).toEqual([2, 3, 4, 5]);

    const mapped = await rpc.map("incrementBytes", [
      { payload: new Uint8Array([10]).buffer, transfer: [] },
    ]);
    expect(Array.from(new Uint8Array(mapped[0] ?? new ArrayBuffer(0)))).toEqual([11]);

    await rpc.terminate();
  });

  it("executes concurrent batch() calls on a 2-worker pool without deadlocking", async () => {
    type Api = {
      squareDelayed: (n: number) => Promise<number>;
    };

    const pool = new WorkerPool({
      size: 2,
      createWorker: () =>
        createChannelWorker((context) =>
          serveWorker<Api>(
            {
              squareDelayed: async (n) => {
                await new Promise((resolve) => setTimeout(resolve, 10));
                return n * n;
              },
            },
            { context },
          ),
        ),
    });

    const rpc = createRpcClient<Api>(pool);
    const [batchA, batchB] = await Promise.all([
      rpc.batch("squareDelayed", [1, 2, 3, 4], { chunkCount: 2 }),
      rpc.batch("squareDelayed", [5, 6, 7, 8], { chunkCount: 2 }),
    ]);

    expect(batchA).toEqual([1, 4, 9, 16]);
    expect(batchB).toEqual([25, 36, 49, 64]);

    await rpc.terminate();
  });

  it("runs startWith() lazily once per worker before first call", async () => {
    let initCalls = 0;
    type Api = {
      init: (multiplier: number) => void;
      compute: (value: number) => number;
    };

    const pool = new WorkerPool({
      size: 2,
      createWorker: () =>
        createChannelWorker((context) => {
          let factor = 1;
          return serveWorker<Api>(
            {
              init: (multiplier) => {
                initCalls += 1;
                factor = multiplier;
              },
              compute: (value) => value * factor,
            },
            { context },
          );
        }),
    });

    const rpc = createRpcClient<Api>(pool).startWith("init", 10);
    const results = await rpc.map("compute", [1, 2, 3, 4]);
    expect(results).toEqual([10, 20, 30, 40]);
    expect(initCalls).toBeGreaterThanOrEqual(1);
    expect(initCalls).toBeLessThanOrEqual(2);

    await rpc.terminate();
  });

  it("replies with WorkerProtocolError for unknown handler types", async () => {
    const pool = new WorkerPool({
      size: 1,
      createWorker: () =>
        createChannelWorker((context) =>
          serveWorker(
            {
              known: () => "ok",
            },
            { context },
          ),
        ),
    });

    const rpc = createRpcClient(pool);
    await expect(rpc.call("doesNotExist", null)).rejects.toMatchObject({
      code: "WORKER_PROTOCOL_ERROR",
    });
    expect(new WorkerProtocolError("x").code).toBe("WORKER_PROTOCOL_ERROR");

    await rpc.terminate();
  });

  it("runs real Node worker_threads workers end-to-end with WorkerRpc", async () => {
    const workerCode = `
      const { parentPort } = require("node:worker_threads");
      parentPort.postMessage({ type: "__WORKER_READY__", payload: null });
      parentPort.on("message", (msg) => {
        if (!msg || typeof msg !== "object") return;
        const { type, payload, meta } = msg;
        if (type === "__RUN_BATCH__" && payload && payload.type === "inc") {
          parentPort.postMessage({
            type: "RESPONSE",
            payload: payload.payloads.map((n) => n + 1),
            meta: { ...meta, isResponse: true },
          });
          return;
        }
        if (type === "inc") {
          parentPort.postMessage({
            type: "RESPONSE",
            payload: payload + 1,
            meta: { ...meta, isResponse: true },
          });
        }
      });
    `;

    type Api = { inc: (n: number) => number };
    const pool = new WorkerPool({
      size: 2,
      createWorker: () => createInlineWorker(workerCode),
    });
    const rpc = createRpcClient<Api>(pool);

    expect(await rpc.call("inc", 41)).toBe(42);
    const [a, b] = await Promise.all([
      rpc.batch("inc", [1, 2, 3, 4], { chunkCount: 2 }),
      rpc.batch("inc", [10, 20, 30, 40], { chunkCount: 2 }),
    ]);
    expect(a).toEqual([2, 3, 4, 5]);
    expect(b).toEqual([11, 21, 31, 41]);

    await rpc.terminate();
  });
});
