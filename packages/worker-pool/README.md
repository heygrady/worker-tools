# @heygrady/worker-pool

Runtime-agnostic worker pool built on `@heygrady/worker-shim`, with a single clean `.` entrypoint
and zero `node:*` imports.

## Features

- Managed `WorkerPool` with `WORKER_READY` / `WORKER_ERROR` lifecycle protocol
  (`isWorkerLifecycleMessage`, `WorkerLifecycleMessage`), startup timeout, crash quarantine, fair
  owner-based waiter scheduling, `AbortSignal`, and `drain` / `cancel` shutdown.
- Structured error hierarchy (`WorkerPoolError`, `WorkerStartupTimeoutError`,
  `WorkerCallAbortedError`, `WorkerClosedError`, `WorkerFailedError`, `WorkerPostMessageError`) with
  `serializeError` / `deserializeError` / `errorFromEvent`.
- Re-exports core shim types (`WorkerLike`, `WorkerContextLike`, `WorkerFactory`,
  `CreateWorkerOptions`, `WorkerScriptUrl`, `WorkerTransferable`) as type-only convenience exports.

## Usage

```ts
import { WorkerPool } from "@heygrady/worker-pool";
import { createWorker } from "@heygrady/worker-shim";

const pool = new WorkerPool({
  createWorker: () => createWorker(new URL("./my.worker.js", import.meta.url)),
  size: 4,
});

await pool.ready();
await pool.run(async (worker) => {
  worker.postMessage({ type: "hello" });
});
await pool.terminate({ mode: "drain" });
```
