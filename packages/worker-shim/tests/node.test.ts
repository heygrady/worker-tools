import { describe, expect, it } from "vite-plus/test";

import {
  createInlineWorker,
  CrossPlatformWorker,
  getHardwareConcurrency,
  hardwareConcurrency,
  NodeCompatWorker,
  unwrapMessageEvent,
  Worker,
  WORKER_READY,
} from "../src/node.ts";

describe("node adapter", () => {
  it("exposes positive hardwareConcurrency from os.availableParallelism() and constructor aliases", () => {
    expect(hardwareConcurrency).toBeGreaterThanOrEqual(1);
    expect(Number.isInteger(hardwareConcurrency)).toBe(true);
    expect(getHardwareConcurrency()).toBe(hardwareConcurrency);
    expect(CrossPlatformWorker).toBe(NodeCompatWorker);
    expect(Worker).toBe(NodeCompatWorker);
  });

  it("spawns a real inline Node worker_threads worker and exchanges CompatMessageEvent", async () => {
    const workerCode = `
      const { parentPort } = require("node:worker_threads");
      parentPort.postMessage({ type: "${WORKER_READY}", payload: null });
      parentPort.on("message", (msg) => {
        if (msg && msg.type === "ping") {
          parentPort.postMessage({ type: "pong", payload: msg.payload * 2 });
        }
      });
    `;

    const worker = createInlineWorker(workerCode);
    const messages: unknown[] = [];

    await new Promise<void>((resolve, reject) => {
      worker.addEventListener("error", (event) => {
        reject(new Error(String(event)));
      });
      worker.addEventListener("message", (event) => {
        const data = unwrapMessageEvent(event);
        messages.push(data);
        if (
          data !== null &&
          typeof data === "object" &&
          "type" in data &&
          data.type === WORKER_READY
        ) {
          worker.postMessage({ type: "ping", payload: 21 });
        } else if (
          data !== null &&
          typeof data === "object" &&
          "type" in data &&
          data.type === "pong"
        ) {
          resolve();
        }
      });
    });

    expect(messages).toContainEqual({ type: WORKER_READY, payload: null });
    expect(messages).toContainEqual({ type: "pong", payload: 42 });
    await worker.terminate();
  });

  it("emits an error event when a worker exits with a non-zero exit code", async () => {
    const worker = createInlineWorker("process.exit(2);");

    const errorEvent = await new Promise<{ message?: string }>((resolve) => {
      worker.addEventListener("error", (event) => {
        resolve(event as { message?: string });
      });
    });

    expect(errorEvent.message).toMatch(/non-zero code 2/);
    await worker.terminate();
  });
});
