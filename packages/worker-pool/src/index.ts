export type {
  CreateWorkerOptions,
  WorkerContextLike,
  WorkerFactory,
  WorkerLike,
  WorkerScriptUrl,
  WorkerTransferable,
} from "@heygrady/worker-shim";
export {
  deserializeError,
  errorFromEvent,
  serializeError,
  type SerializedError,
  WorkerCallAbortedError,
  WorkerClosedError,
  WorkerFailedError,
  WorkerPoolError,
  WorkerPostMessageError,
  WorkerStartupTimeoutError,
} from "./errors.ts";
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
  WORKER_ERROR,
  WORKER_READY,
  type WorkerLifecycleMessage,
} from "./protocol.ts";
