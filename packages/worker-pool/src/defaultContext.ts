import type {
  WorkerContextEventType,
  WorkerContextLike,
  WorkerEngineOptions,
  WorkerEventType,
  WorkerLike,
  WorkerScriptUrl,
  WorkerTransferable,
} from "./types.ts";

interface DefaultWorkerInstance {
  postMessage(message: unknown, transfer?: WorkerTransferable[]): void;
  terminate(): void;
  addEventListener(type: string, listener: (event: unknown) => void): void;
  removeEventListener(type: string, listener: (event: unknown) => void): void;
}

type DefaultWorkerConstructor = new (
  url: WorkerScriptUrl,
  options?: { name?: string; type?: "classic" | "module"; credentials?: string },
) => DefaultWorkerInstance;

interface DefaultGlobalScope {
  Worker?: DefaultWorkerConstructor;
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

function wrapWebWorker(
  url: WorkerScriptUrl,
  options: WorkerEngineOptions = {},
  objectUrl?: string,
): WorkerLike {
  if (defaultGlobal.Worker === undefined) {
    throw new Error(
      "Use @heygrady/worker-pool/node or @heygrady/worker-pool/browser in this runtime.",
    );
  }
  const worker = new defaultGlobal.Worker(url, {
    credentials: options.credentials,
    name: options.name,
    type: options.type ?? "module",
  });
  return {
    addEventListener(type: WorkerEventType, listener: (event: unknown) => void): void {
      worker.addEventListener(type, listener);
    },
    removeEventListener(type: WorkerEventType, listener: (event: unknown) => void): void {
      worker.removeEventListener(type, listener);
    },
    postMessage(message: unknown, transfer?: WorkerTransferable[]): void {
      worker.postMessage(message, transfer);
    },
    terminate(): void {
      worker.terminate();
      if (objectUrl !== undefined) {
        URL.revokeObjectURL(objectUrl);
      }
    },
  };
}

export function createWorker(url: WorkerScriptUrl, options?: WorkerEngineOptions): WorkerLike {
  return wrapWebWorker(url, options);
}

export function createInlineWorker(code: string, options?: WorkerEngineOptions): WorkerLike {
  if (
    defaultGlobal.Worker === undefined ||
    typeof Blob === "undefined" ||
    typeof URL.createObjectURL !== "function"
  ) {
    throw new Error(
      "Use @heygrady/worker-pool/node or @heygrady/worker-pool/browser in this runtime.",
    );
  }
  const blob = new Blob([code], { type: "text/javascript" });
  const objectUrl = URL.createObjectURL(blob);
  return wrapWebWorker(objectUrl, options, objectUrl);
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
