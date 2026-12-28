export type {
  WorkerContextLike,
  WorkerEngineOptions,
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
  WorkerCallTimeoutError,
  WorkerClosedError,
  WorkerFailedError,
  WorkerPoolError,
  WorkerPostMessageError,
  WorkerProtocolError,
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
