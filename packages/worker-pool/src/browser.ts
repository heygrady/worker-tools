import type {
  WorkerContextEventType,
  WorkerContextLike,
  WorkerEngineOptions,
  WorkerEventType,
  WorkerLike,
  WorkerScriptUrl,
  WorkerTransferable,
} from "./types.ts";

export { WORKER_ERROR, WORKER_READY } from "./protocol.ts";
export {
  deserializeError,
  errorFromEvent,
  serializeError,
  type SerializedError,
  WorkerCallAbortedError,
  WorkerCallTimeoutError,
  WorkerClosedError,
  WorkerFailedError,
  WorkerPoolError,
  WorkerPostMessageError,
  WorkerProtocolError,
  WorkerStartupTimeoutError,
} from "./errors.ts";
export {
  CompatErrorEvent,
  CompatMessageEvent,
  type WorkerErrorEventLike,
  type WorkerMessageEventLike,
} from "./events.ts";
export { WorkerPool } from "./pool.ts";
export {
  type AcquireOptions,
  type TerminateOptions,
  type WorkerFailureListener,
  type WorkerMessageListener,
  type WorkerPoolOptions,
  type WorkerState,
} from "./poolSupport.ts";
export {
  isWorkerLifecycleMessage,
  unwrapMessageEvent,
  type WorkerContextEventType,
  type WorkerContextLike,
  type WorkerEngineOptions,
  type WorkerEventType,
  type WorkerFactory,
  type WorkerLifecycleMessage,
  type WorkerLike,
  type WorkerScriptUrl,
  type WorkerTransferable,
} from "./types.ts";

interface BrowserWorkerInstance {
  postMessage(message: unknown, transfer?: WorkerTransferable[]): void;
  terminate(): void;
  addEventListener(type: string, listener: (event: unknown) => void): void;
  removeEventListener(type: string, listener: (event: unknown) => void): void;
}

type BrowserWorkerConstructor = new (
  url: WorkerScriptUrl,
  options?: { name?: string; type?: "classic" | "module"; credentials?: string },
) => BrowserWorkerInstance;

interface BrowserGlobalScope {
  Worker?: BrowserWorkerConstructor;
  navigator?: { hardwareConcurrency?: number };
  postMessage?: (message: unknown, transfer?: WorkerTransferable[]) => void;
  addEventListener?: (type: string, listener: (event: unknown) => void) => void;
  removeEventListener?: (type: string, listener: (event: unknown) => void) => void;
  close?: () => void;
}

const browserGlobal = globalThis as unknown as BrowserGlobalScope;

export const hardwareConcurrency: number =
  typeof browserGlobal.navigator?.hardwareConcurrency === "number" &&
  browserGlobal.navigator.hardwareConcurrency > 0
    ? browserGlobal.navigator.hardwareConcurrency
    : 4;

export function getHardwareConcurrency(): number {
  return hardwareConcurrency;
}

export class BrowserWorker implements WorkerLike {
  private readonly worker: BrowserWorkerInstance;
  private readonly objectUrl: string | undefined;

  constructor(url: WorkerScriptUrl, options: WorkerEngineOptions = {}, objectUrl?: string) {
    if (browserGlobal.Worker === undefined) {
      throw new Error("Web Worker is not available in this runtime.");
    }
    this.objectUrl = objectUrl;
    this.worker = new browserGlobal.Worker(url, {
      credentials: options.credentials,
      name: options.name,
      type: options.type ?? "module",
    });
  }

  public addEventListener(type: WorkerEventType, listener: (event: unknown) => void): void {
    this.worker.addEventListener(type, listener);
  }

  public removeEventListener(type: WorkerEventType, listener: (event: unknown) => void): void {
    this.worker.removeEventListener(type, listener);
  }

  public postMessage(message: unknown, transfer?: WorkerTransferable[]): void {
    this.worker.postMessage(message, transfer);
  }

  public terminate(): void {
    this.worker.terminate();
    if (this.objectUrl !== undefined) {
      URL.revokeObjectURL(this.objectUrl);
    }
  }
}

export function createWorker(url: WorkerScriptUrl, options?: WorkerEngineOptions): WorkerLike {
  return new BrowserWorker(url, options);
}

/**
 * Create a browser Web Worker from an inline JavaScript source string using a Blob URL.
 * The Blob URL is automatically revoked when `terminate()` is called.
 */
export function createInlineWorker(code: string, options?: WorkerEngineOptions): WorkerLike {
  const blob = new Blob([code], { type: "text/javascript" });
  const objectUrl = URL.createObjectURL(blob);
  return new BrowserWorker(objectUrl, options, objectUrl);
}

export const workerContext: WorkerContextLike = {
  postMessage(message: unknown, transfer?: WorkerTransferable[]) {
    if (typeof browserGlobal.postMessage !== "function") {
      throw new Error("Worker global postMessage is not available in this runtime.");
    }
    browserGlobal.postMessage(message, transfer);
  },

  addEventListener(type: WorkerContextEventType, listener: (event: unknown) => void) {
    browserGlobal.addEventListener?.(type, listener);
  },

  removeEventListener(type: WorkerContextEventType, listener: (event: unknown) => void) {
    browserGlobal.removeEventListener?.(type, listener);
  },

  close() {
    browserGlobal.close?.();
  },
};
