import type { WorkerContextEventType, WorkerContextLike, WorkerTransferable } from "./types.ts";

interface DefaultGlobalScope {
  navigator?: { hardwareConcurrency?: number };
  postMessage?: (message: unknown, transfer?: WorkerTransferable[]) => void;
  addEventListener?: (type: string, listener: (event: unknown) => void) => void;
  removeEventListener?: (type: string, listener: (event: unknown) => void) => void;
  close?: () => void;
}

const defaultGlobal = globalThis as unknown as DefaultGlobalScope;

export const hardwareConcurrency: number =
  typeof defaultGlobal.navigator?.hardwareConcurrency === "number" &&
  defaultGlobal.navigator.hardwareConcurrency > 0
    ? defaultGlobal.navigator.hardwareConcurrency
    : 2;

export function getHardwareConcurrency(): number {
  return hardwareConcurrency;
}

export const workerContext: WorkerContextLike = {
  postMessage(message: unknown, transfer?: WorkerTransferable[]) {
    if (typeof defaultGlobal.postMessage !== "function") {
      throw new Error(
        "Use @heygrady/worker-pool/node or @heygrady/worker-pool/browser in this runtime.",
      );
    }
    defaultGlobal.postMessage(message, transfer);
  },

  addEventListener(type: WorkerContextEventType, listener: (event: unknown) => void) {
    defaultGlobal.addEventListener?.(type, listener);
  },

  removeEventListener(type: WorkerContextEventType, listener: (event: unknown) => void) {
    defaultGlobal.removeEventListener?.(type, listener);
  },

  close() {
    defaultGlobal.close?.();
  },
};
