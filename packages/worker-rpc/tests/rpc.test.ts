import { MessageChannel } from "node:worker_threads";

import {
  CompatMessageEvent,
  createInlineWorker,
  WorkerCallAbortedError,
  WorkerCallTimeoutError,
  type WorkerContextEventType,
  type WorkerContextLike,
  type WorkerEventType,
  type WorkerLike,
  WorkerPool,
  WorkerProtocolError,
  type WorkerTransferable,
} from "@heygrady/worker-pool/node";
import { describe, expect, it } from "vite-plus/test";

import {
  createRpcClient,
  isTransferEnvelope,
  serveWorker,
  type TransferEnvelope,
  unwrapTransfer,
  withTransfer,
  WorkerRpcServer,
} from "../src/index.ts";

/**
 * In-process worker backed by a real `MessageChannel`, so `structuredClone` and
 * `Transferable` detachment behave identically to real browser/Node workers while
 * running `serveWorker` and `WorkerRpcServer` directly in TypeScript.
 */
function createChannelWorker(setup: (context: WorkerContextLike) => WorkerRpcServer): WorkerLike {
  const { port1, port2 } = new MessageChannel();
  const port1Listeners = new WeakMap<(event: unknown) => void, (data: unknown) => void>();
  const port2Listeners = new WeakMap<(event: unknown) => void, (data: unknown) => void>();

  const workerContext: WorkerContextLike = {
    postMessage(message: unknown, transfer?: WorkerTransferable[]) {
      port2.postMessage(message, transfer as never);
    },
    addEventListener(type: WorkerContextEventType, listener: (event: unknown) => void) {
      if (type !== "message" && type !== "messageerror") {
        return;
      }
      const wrapped = (data: unknown) => {
        listener(new CompatMessageEvent(data));
      };
      port2Listeners.set(listener, wrapped);
      port2.on(type, wrapped);
    },
    removeEventListener(type: WorkerContextEventType, listener: (event: unknown) => void) {
      const wrapped = port2Listeners.get(listener);
      if (wrapped === undefined) {
        return;
      }
      port2.off(type, wrapped);
      port2Listeners.delete(listener);
    },
    close() {
      port2.close();
    },
  };

  const server = setup(workerContext);

  const worker: WorkerLike = {
    postMessage(message: unknown, transfer?: WorkerTransferable[]) {
      port1.postMessage(message, transfer as never);
    },
    terminate() {
      server.close();
      port1.close();
      port2.close();
    },
    addEventListener(type: WorkerEventType, listener: (event: unknown) => void) {
      if (type !== "message" && type !== "messageerror") {
        return;
      }
      const wrapped = (data: unknown) => {
        listener(new CompatMessageEvent(data));
      };
      port1Listeners.set(listener, wrapped);
      port1.on(type, wrapped);
    },
    removeEventListener(type: WorkerEventType, listener: (event: unknown) => void) {
      const wrapped = port1Listeners.get(listener);
      if (wrapped === undefined) {
        return;
      }
      port1.off(type, wrapped);
      port1Listeners.delete(listener);
    },
  };

  return worker;
}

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
  it("supports typed call, send, map, and plain objects containing { payload }", async () => {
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
    const mapped = await rpc.map("double", [1, 2, 3, 4]);
    expect(mapped).toEqual([2, 4, 6, 8]);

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
    const input = new Uint8Array([1, 2, 3, 4]);
    const rawBuffer = input.buffer;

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

  it("isolates multiple multiplexed clients sharing a single WorkerPool", async () => {
    const pool = new WorkerPool({
      size: 1,
      createWorker: () =>
        createChannelWorker((context) => {
          const server = new WorkerRpcServer({ context });
          server.channel("alpha").register("who", () => "from-alpha");
          server.channel("beta").register("who", () => "from-beta");
          server.ready();
          return server;
        }),
    });

    type SharedApi = { who: () => string };
    const alpha = createRpcClient<SharedApi>(pool, { channel: "alpha" });
    const beta = createRpcClient<SharedApi>(pool, { channel: "beta" });

    expect(await alpha.call("who", undefined)).toBe("from-alpha");
    expect(await beta.call("who", undefined)).toBe("from-beta");

    alpha.leave();
    expect(await beta.call("who", undefined)).toBe("from-beta");

    await pool.terminate();
  });

  it("supports worker→main callbacks via context.call()", async () => {
    type Api = {
      askMain: (value: number) => Promise<number>;
    };

    const pool = new WorkerPool({
      size: 1,
      createWorker: () =>
        createChannelWorker((context) =>
          serveWorker<Api>(
            {
              askMain: async (value, ctx) => {
                const factor = await ctx.call<number>("getFactor", { value });
                return value * factor;
              },
            },
            { context },
          ),
        ),
    });

    const rpc = createRpcClient<Api>(pool);
    rpc.on("getFactor", () => 7);

    expect(await rpc.call("askMain", 6)).toBe(42);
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

  it("rejects calls on timeout and abort", async () => {
    type Api = {
      slow: (ms: number) => Promise<string>;
    };

    const pool = new WorkerPool({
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

    const rpc = createRpcClient<Api>(pool);
    await expect(rpc.call("slow", 200, { timeout: 25 })).rejects.toBeInstanceOf(
      WorkerCallTimeoutError,
    );
    await pool.terminate();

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
