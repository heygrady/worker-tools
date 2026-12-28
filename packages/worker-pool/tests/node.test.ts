import { describe, expect, it } from "vite-plus/test";

import { createInlineWorker, hardwareConcurrency, WORKER_READY, WorkerPool } from "../src/node.ts";

describe("node adapter", () => {
  it("exposes positive hardwareConcurrency from os.availableParallelism()", () => {
    expect(hardwareConcurrency).toBeGreaterThanOrEqual(1);
    expect(Number.isInteger(hardwareConcurrency)).toBe(true);
  });

  it("spawns real inline Node worker_threads workers in a WorkerPool", async () => {
    const workerCode = `
      const { parentPort } = require("node:worker_threads");
      parentPort.postMessage({ type: "${WORKER_READY}", payload: null });
      parentPort.on("message", (msg) => {
        if (msg && msg.type === "ping") {
          parentPort.postMessage({ type: "pong", payload: msg.payload * 2 });
        }
      });
    `;

    const pool = new WorkerPool({
      size: 2,
      createWorker: () => createInlineWorker(workerCode),
    });

    const received: unknown[] = [];
    pool.addMessageListener((msg) => {
      received.push(msg);
    });

    await pool.ready();
    await pool.run(
      (worker) =>
        new Promise<void>((resolve) => {
          const stop = pool.addMessageListener((msg, from) => {
            if (from === worker) {
              stop();
              resolve();
            }
          });
          worker.postMessage({ type: "ping", payload: 21 });
        }),
    );

    expect(received).toContainEqual({ type: "pong", payload: 42 });
    await pool.terminate();
  });

  it("emits an error event when a worker exits with a non-zero exit code", async () => {
    const pool = new WorkerPool({
      size: 1,
      waitForReady: false,
      createWorker: () => createInlineWorker("process.exit(2);"),
    });

    const failure = await new Promise<Error>((resolve) => {
      pool.addFailureListener((_worker, error) => {
        resolve(error);
      });
    });

    expect(failure.message).toMatch(/non-zero code 2/);
    await pool.terminate();
  });
});
