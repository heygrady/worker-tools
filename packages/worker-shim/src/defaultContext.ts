import type {
  CreateWorkerOptions,
  WorkerContextEventType,
  WorkerContextLike,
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

export class CrossPlatformWorker implements WorkerLike {
  private readonly worker: DefaultWorkerInstance;
  private readonly objectUrl: string | undefined;

  constructor(url: WorkerScriptUrl, options: CreateWorkerOptions = {}, objectUrl?: string) {
    if (defaultGlobal.Worker === undefined) {
      throw new Error(
        "Use @heygrady/worker-shim/node or @heygrady/worker-shim/browser in this runtime.",
      );
    }
    this.objectUrl = objectUrl;
    this.worker = new defaultGlobal.Worker(url, {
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

export { CrossPlatformWorker as Worker };

export function createWorker(url: WorkerScriptUrl, options?: CreateWorkerOptions): WorkerLike {
  return new CrossPlatformWorker(url, options);
}

export function createInlineWorker(code: string, options?: CreateWorkerOptions): WorkerLike {
  if (
    defaultGlobal.Worker === undefined ||
    typeof Blob === "undefined" ||
    typeof URL.createObjectURL !== "function"
  ) {
    throw new Error(
      "Use @heygrady/worker-shim/node or @heygrady/worker-shim/browser in this runtime.",
    );
  }
  const blob = new Blob([code], { type: "text/javascript" });
  const objectUrl = URL.createObjectURL(blob);
  return new CrossPlatformWorker(objectUrl, options, objectUrl);
}

export const workerContext: WorkerContextLike = {
  postMessage(message: unknown, transfer?: WorkerTransferable[]) {
    if (typeof defaultGlobal.postMessage !== "function") {
      throw new Error(
        "Use @heygrady/worker-shim/node or @heygrady/worker-shim/browser in this runtime.",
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
