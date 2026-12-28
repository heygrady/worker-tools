import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it, vi } from "vite-plus/test";

import {
  createInlineWorker,
  createWorker,
  getHardwareConcurrency,
  hardwareConcurrency,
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

    const nodeInBrowser = browserImports.filter((s) => s.startsWith("node:"));
    const nodeInIndex = indexImports.filter((s) => s.startsWith("node:"));

    expect(nodeInBrowser).toEqual([]);
    expect(nodeInIndex).toEqual([]);
  });

  it("exposes positive hardwareConcurrency", () => {
    expect(hardwareConcurrency).toBeGreaterThanOrEqual(1);
    expect(getHardwareConcurrency()).toBe(hardwareConcurrency);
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
