import { MessageChannel } from "node:worker_threads";

import {
  CompatMessageEvent,
  type WorkerContextEventType,
  type WorkerContextLike,
  type WorkerEventType,
  type WorkerLike,
  type WorkerTransferable,
} from "@heygrady/worker-pool/node";

import type { WorkerRpcServer } from "../src/index.ts";

/**
 * In-process worker backed by a real `MessageChannel`, so `structuredClone` and
 * `Transferable` detachment behave identically to real browser/Node workers while
 * running `serveWorker` and `WorkerRpcServer` directly in TypeScript.
 */
export function createChannelWorker(
  setup: (context: WorkerContextLike) => WorkerRpcServer,
): WorkerLike {
  const { port1, port2 } = new MessageChannel();
  const port1Listeners = new WeakMap<(event: unknown) => void, (data: unknown) => void>();
  const port2Listeners = new WeakMap<(event: unknown) => void, (data: unknown) => void>();

  const workerContext: WorkerContextLike = {
    postMessage(message: unknown, transfer?: WorkerTransferable[]) {
      port2.postMessage(message, transfer as never);
    },
    addEventListener(type: WorkerContextEventType, listener: (event: unknown) => void) {
      if (type !== "message" && type !== "messageerror") {
        return;
      }
      const wrapped = (data: unknown) => {
        listener(new CompatMessageEvent(data));
      };
      port2Listeners.set(listener, wrapped);
      port2.on(type, wrapped);
    },
    removeEventListener(type: WorkerContextEventType, listener: (event: unknown) => void) {
      const wrapped = port2Listeners.get(listener);
      if (wrapped === undefined) {
        return;
      }
      port2.off(type, wrapped);
      port2Listeners.delete(listener);
    },
    close() {
      port2.close();
    },
  };

  const server = setup(workerContext);

  return {
    postMessage(message: unknown, transfer?: WorkerTransferable[]) {
      port1.postMessage(message, transfer as never);
    },
    terminate() {
      server.close();
      port1.close();
      port2.close();
    },
    addEventListener(type: WorkerEventType, listener: (event: unknown) => void) {
      if (type !== "message" && type !== "messageerror") {
        return;
      }
      const wrapped = (data: unknown) => {
        listener(new CompatMessageEvent(data));
      };
      port1Listeners.set(listener, wrapped);
      port1.on(type, wrapped);
    },
    removeEventListener(type: WorkerEventType, listener: (event: unknown) => void) {
      const wrapped = port1Listeners.get(listener);
      if (wrapped === undefined) {
        return;
      }
      port1.off(type, wrapped);
      port1Listeners.delete(listener);
    },
  };
}
