import { availableParallelism } from "node:os";
import { isAbsolute, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { Worker as NodeWorker, parentPort } from "node:worker_threads";

type NodeTransferList = Parameters<NodeWorker["postMessage"]>[1];
type ParentPortTransferList = Parameters<NonNullable<typeof parentPort>["postMessage"]>[1];

import { CompatErrorEvent, CompatMessageEvent } from "./events.ts";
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

export const hardwareConcurrency: number = Math.max(1, availableParallelism());

export function getHardwareConcurrency(): number {
  return hardwareConcurrency;
}

export class NodeCompatWorker implements WorkerLike {
  private readonly worker: NodeWorker;
  private readonly listeners = new WeakMap<(event: unknown) => void, (message: unknown) => void>();
  private isTerminated = false;

  constructor(url: WorkerScriptUrl, options: WorkerEngineOptions = {}) {
    const filename = options.eval === true ? url : normalizeNodeWorkerUrl(url);
    this.worker = new NodeWorker(filename, {
      eval: options.eval,
      execArgv: options.execArgv ?? stripDevelopmentConditions(process.execArgv),
      name: options.name,
      workerData: options.workerData,
    });
    this.worker.on("exit", (code) => {
      if (code !== 0 && !this.isTerminated) {
        this.worker.emit("error", new Error(`Worker exited with non-zero code ${String(code)}`));
      }
    });
  }

  public addEventListener(type: WorkerEventType, listener: (event: unknown) => void): void {
    const nodeListener = (message: unknown) => {
      if (type === "message" || type === "messageerror") {
        listener(new CompatMessageEvent(message));
      } else if (type === "error") {
        listener(
          new CompatErrorEvent(message instanceof Error ? message : new Error(String(message))),
        );
      } else {
        listener(message);
      }
    };
    this.listeners.set(listener, nodeListener);
    this.worker.on(type, nodeListener);
  }

  public removeEventListener(type: WorkerEventType, listener: (event: unknown) => void): void {
    const nodeListener = this.listeners.get(listener);
    if (nodeListener === undefined) {
      return;
    }
    this.worker.off(type, nodeListener);
    this.listeners.delete(listener);
  }

  public postMessage(message: unknown, transfer?: WorkerTransferable[]): void {
    this.worker.postMessage(message, transfer as NodeTransferList);
  }

  public async terminate(): Promise<void> {
    this.isTerminated = true;
    await this.worker.terminate();
  }
}

export function createWorker(url: WorkerScriptUrl, options?: WorkerEngineOptions): WorkerLike {
  return new NodeCompatWorker(url, options);
}

/**
 * Create a Node `worker_threads` Worker from an inline JavaScript source string (`eval: true`).
 */
export function createInlineWorker(code: string, options?: WorkerEngineOptions): WorkerLike {
  return new NodeCompatWorker(code, { ...options, eval: true });
}

function normalizeNodeWorkerUrl(url: WorkerScriptUrl): string | URL {
  if (typeof url === "string") {
    if (isAbsolute(url)) {
      return pathToFileURL(url);
    }
    return url;
  }

  if (url.protocol === "data:" || url.protocol === "file:") {
    return url;
  }

  if (url.pathname.startsWith("/")) {
    return pathToFileURL(resolve(process.cwd(), url.pathname.slice(1)));
  }

  return url;
}

function stripDevelopmentConditions(execArgv: readonly string[]): string[] {
  const filtered: string[] = [];
  for (let i = 0; i < execArgv.length; i += 1) {
    const arg = execArgv[i];
    if (arg === "--conditions" && execArgv[i + 1] === "development") {
      i += 1;
      continue;
    }
    if (arg === "--conditions=development") {
      continue;
    }
    if (arg !== undefined) {
      filtered.push(arg);
    }
  }
  return filtered;
}

function createNodeWorkerContext(): WorkerContextLike {
  const listeners = new WeakMap<(event: unknown) => void, (message: unknown) => void>();

  return {
    postMessage(message: unknown, transfer?: WorkerTransferable[]) {
      parentPort?.postMessage(message, transfer as ParentPortTransferList);
    },
    addEventListener(type: WorkerContextEventType, listener: (event: unknown) => void) {
      if (type === "error") {
        const nodeListener = (error: unknown) => {
          const err = error instanceof Error ? error : new Error(String(error));
          listener(new CompatErrorEvent(err));
        };
        listeners.set(listener, nodeListener);
        process.on("uncaughtException", nodeListener);
        process.on("unhandledRejection", nodeListener);
        return;
      }

      const nodeListener = (message: unknown) => {
        if (type === "message" || type === "messageerror") {
          listener(new CompatMessageEvent(message));
        } else {
          listener(message);
        }
      };
      listeners.set(listener, nodeListener);
      parentPort?.on(type, nodeListener);
    },
    removeEventListener(type: WorkerContextEventType, listener: (event: unknown) => void) {
      const nodeListener = listeners.get(listener);
      if (nodeListener === undefined) {
        return;
      }
      if (type === "error") {
        process.off("uncaughtException", nodeListener);
        process.off("unhandledRejection", nodeListener);
      } else {
        parentPort?.off(type, nodeListener);
      }
      listeners.delete(listener);
    },
    close() {
      parentPort?.close();
    },
  };
}

export const workerContext: WorkerContextLike = createNodeWorkerContext();
