# @heygrady/worker-shim

Zero-dependency cross-platform interface contract and runtime shim for browser Web Workers and Node
`worker_threads`, with dual `browser` and `node` entrypoints (`.`, `./browser`, `./node`).

## Install

```sh
yarn add @heygrady/worker-shim
```

## Exports

- **Types:** `WorkerLike`, `WorkerContextLike`, `WorkerFactory`, `CreateWorkerOptions`,
  `WorkerScriptUrl`, `WorkerEventType`, `WorkerContextEventType`, `WorkerTransferable`,
  `WorkerMessageEvent`, `WorkerErrorEvent`, `WorkerMessageEventLike`, `WorkerErrorEventLike`.
- **Events & helpers:** `CompatMessageEvent`, `CompatErrorEvent`, `unwrapMessageEvent`.
- **Runtime adapters:** `CrossPlatformWorker` / `Worker`, `createWorker`, `createInlineWorker`,
  `workerContext`, `hardwareConcurrency`, `getHardwareConcurrency`.

## Usage

```ts
import { createWorker, hardwareConcurrency } from "@heygrady/worker-shim";

const worker = createWorker(new URL("./my.worker.js", import.meta.url));
worker.addEventListener("message", (event) => {
  console.log(event, hardwareConcurrency);
});
```
