import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it, vi } from "vite-plus/test";

import {
  BrowserWorker,
  CompatErrorEvent,
  CompatMessageEvent,
  createInlineWorker,
  createWorker,
  CrossPlatformWorker,
  getHardwareConcurrency,
  hardwareConcurrency,
  isWorkerLifecycleMessage,
  unwrapMessageEvent,
  Worker,
  WORKER_ERROR,
  WORKER_READY,
} from "../src/browser.ts";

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

describe("browser entrypoint", () => {
  it("has zero node:* imports directly or transitively", () => {
    const browserImports = collectTransitiveImports(resolve(SRC_DIR, "browser.ts"));
    const indexImports = collectTransitiveImports(resolve(SRC_DIR, "index.ts"));

    expect(browserImports.filter((s) => s.startsWith("node:"))).toEqual([]);
    expect(indexImports.filter((s) => s.startsWith("node:"))).toEqual([]);
  });

  it("exposes positive hardwareConcurrency, aliases, events, and protocol constants", () => {
    expect(hardwareConcurrency).toBeGreaterThanOrEqual(1);
    expect(getHardwareConcurrency()).toBe(hardwareConcurrency);
    expect(CrossPlatformWorker).toBe(BrowserWorker);
    expect(Worker).toBe(BrowserWorker);
    expect(WORKER_READY).toBe("__WORKER_READY__");
    expect(WORKER_ERROR).toBe("__WORKER_ERROR__");

    const msg = new CompatMessageEvent({ type: WORKER_READY });
    expect(unwrapMessageEvent(msg)).toEqual({ type: WORKER_READY });
    expect(isWorkerLifecycleMessage(msg.data)).toBe(true);
    expect(isWorkerLifecycleMessage(null)).toBe(false);

    const err = new CompatErrorEvent(new Error("boom"));
    expect(err.type).toBe("error");
    expect(err.message).toBe("boom");
  });

  it("wraps globalThis.Worker and revokes Blob URLs on inline worker terminate()", async () => {
    const terminated = vi.fn<() => void>();
    const posted: unknown[] = [];
    const createdUrls: unknown[] = [];

    class MockWebWorker {
      constructor(url: unknown) {
        createdUrls.push(url);
      }
      postMessage(msg: unknown) {
        posted.push(msg);
      }
      terminate() {
        terminated();
      }
      addEventListener() {
        // noop
      }
      removeEventListener() {
        // noop
      }
    }

    const originalWorker = (globalThis as Record<string, unknown>).Worker;
    const createObjectURLSpy = vi
      .spyOn(URL, "createObjectURL")
      .mockReturnValue("blob:mock-inline-worker");
    const revokeObjectURLSpy = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    (globalThis as Record<string, unknown>).Worker = MockWebWorker;

    try {
      const worker = createWorker("https://example.com/worker.js");
      worker.postMessage({ ping: 1 });
      await worker.terminate();
      expect(posted).toEqual([{ ping: 1 }]);
      expect(createdUrls[0]).toBe("https://example.com/worker.js");
      expect(revokeObjectURLSpy).not.toHaveBeenCalled();

      const inline = createInlineWorker("self.postMessage('hi');");
      expect(createdUrls[1]).toBe("blob:mock-inline-worker");
      await inline.terminate();
      expect(revokeObjectURLSpy).toHaveBeenCalledWith("blob:mock-inline-worker");
      expect(terminated).toHaveBeenCalledTimes(2);
    } finally {
      (globalThis as Record<string, unknown>).Worker = originalWorker;
      createObjectURLSpy.mockRestore();
      revokeObjectURLSpy.mockRestore();
    }
  });
});
