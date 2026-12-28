import { unwrapMessageEvent, type WorkerLike } from "@heygrady/worker-shim";

import { deserializeError, errorFromEvent, WorkerFailedError } from "./errors.ts";
import { listenToWorker, type WorkerMessageListener, type WorkerRecord } from "./poolSupport.ts";
import { isWorkerLifecycleMessage, WORKER_ERROR, WORKER_READY } from "./protocol.ts";

export function formatWorkerOrigin(createWorkerFn: () => WorkerLike): string {
  const source = String(createWorkerFn).replaceAll(/\s+/g, " ");
  return `Factory: ${source.length > 240 ? `${source.slice(0, 240)}…` : source}`;
}

export interface AttachWorkerCallbacks {
  index: number;
  origin: () => string;
  onReady: (worker: WorkerLike) => void;
  onMessage: (data: unknown, worker: WorkerLike) => void;
  onQuarantine: (worker: WorkerLike, error: WorkerFailedError) => void;
}

export function attachWorkerListeners(
  record: WorkerRecord,
  callbacks: AttachWorkerCallbacks,
): void {
  const { worker } = record;
  const fail = (error: Error | undefined): void => {
    const detail = error?.message ?? "no reason was given";
    const message =
      record.state === "starting"
        ? `Worker ${String(callbacks.index)} could not start: ${detail}. ${callbacks.origin()}`
        : `Worker ${String(callbacks.index)} failed: ${detail}`;
    callbacks.onQuarantine(worker, new WorkerFailedError(message, error));
  };

  record.stopListening.push(
    listenToWorker(worker, "message", (event) => {
      const data = unwrapMessageEvent(event);
      if (isWorkerLifecycleMessage(data)) {
        if (data.type === WORKER_READY) {
          if (record.state === "starting") {
            callbacks.onReady(worker);
          }
          return;
        }
        if (data.type === WORKER_ERROR) {
          fail(deserializeError(data.payload));
          return;
        }
      }
      callbacks.onMessage(data, worker);
    }),
    listenToWorker(worker, "error", (event) => {
      fail(errorFromEvent(event));
    }),
    listenToWorker(worker, "messageerror", () => {
      fail(new Error("a message could not be deserialized"));
    }),
    listenToWorker(worker, "exit", (code) => {
      if (record.state === "closing" || record.state === "closed") {
        return;
      }
      fail(new Error(`it exited with code ${String(code)}`));
    }),
  );
}

export function notifyMessageListeners(
  listeners: ReadonlySet<WorkerMessageListener>,
  data: unknown,
  worker: WorkerLike,
): void {
  for (const listener of listeners) {
    listener(data, worker);
  }
}

export async function terminateEveryWorker(records: readonly WorkerRecord[]): Promise<void> {
  await Promise.allSettled(
    records.map(async (record) => {
      if (record.state === "closed") {
        return;
      }
      record.state = "closing";
      try {
        await record.worker.terminate();
      } finally {
        for (const stop of record.stopListening.splice(0)) {
          stop();
        }
        record.state = "closed";
      }
    }),
  );
}
