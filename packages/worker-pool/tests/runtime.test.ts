import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { createInlineWorker } from "@heygrady/worker-shim/node";
import { describe, expect, it } from "vite-plus/test";

import { WORKER_READY, WorkerPool } from "../src/index.ts";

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

describe("worker-pool runtime agnosticism & node integration", () => {
  it("has zero node:* imports directly or transitively in worker-pool src", () => {
    const indexImports = collectTransitiveImports(resolve(SRC_DIR, "index.ts"));
    expect(indexImports.filter((s) => s.startsWith("node:"))).toEqual([]);
  });

  it("spawns real inline Node worker_threads workers via @heygrady/worker-shim/node", async () => {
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
});
