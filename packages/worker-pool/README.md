# @heygrady/worker-pool

Zero-dependency worker pool for browser Web Workers and Node `worker_threads`, with dual `browser`
and `node` entrypoints (`.`, `./browser`, `./node`).

## Features

- Cross-platform `WorkerLike` / `WorkerContextLike` adapters (`createWorker`, `createInlineWorker`,
  `workerContext`, `hardwareConcurrency`).
- Structured error hierarchy (`WorkerPoolError`, `WorkerStartupTimeoutError`,
  `WorkerCallTimeoutError`, `WorkerCallAbortedError`, `WorkerClosedError`, `WorkerFailedError`,
  `WorkerPostMessageError`, `WorkerProtocolError`) with `serializeError` / `deserializeError`.
- Managed `WorkerPool` with `WORKER_READY` handshake, startup timeout, crash quarantine, fair
  owner-based waiter scheduling, `AbortSignal`, and `drain` / `cancel` shutdown.

## Usage

```ts
import { createWorker, WorkerPool } from "@heygrady/worker-pool";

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
