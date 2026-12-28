# @heygrady/worker-shim

Zero-dependency cross-platform interface contract and runtime shim for browser Web Workers and Node
`worker_threads`, with dual `browser` and `node` entrypoints (`.`, `./browser`, `./node`).

## Exports

- **Types:** `WorkerLike`, `WorkerContextLike`, `WorkerFactory`, `WorkerEngineOptions`,
  `WorkerScriptUrl`, `WorkerEventType`, `WorkerContextEventType`, `WorkerTransferable`,
  `WorkerMessageEvent`, `WorkerErrorEvent`, `WorkerMessageEventLike`, `WorkerErrorEventLike`,
  `WorkerLifecycleMessage`.
- **Events & protocol constants:** `CompatMessageEvent`, `CompatErrorEvent`, `WORKER_READY`,
  `WORKER_ERROR`, `isWorkerLifecycleMessage`, `unwrapMessageEvent`.
- **Runtime adapters:** `CrossPlatformWorker` / `Worker`, `createWorker`, `createInlineWorker`,
  `workerContext`, `hardwareConcurrency`, `getHardwareConcurrency`.

## Usage

```ts
import { createWorker, hardwareConcurrency, WORKER_READY } from "@heygrady/worker-shim";

const worker = createWorker(new URL("./my.worker.js", import.meta.url));
worker.addEventListener("message", (event) => {
  console.log(event, hardwareConcurrency, WORKER_READY);
});
```
