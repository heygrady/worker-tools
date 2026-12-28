# worker-tools

TypeScript libraries for running managed worker pools and typed RPC across browser Web Workers and
Node `worker_threads`.

## Packages

- [`@heygrady/worker-shim`](packages/worker-shim/README.md): Zero-dependency cross-platform worker
  interface contract and runtime shim with dual `browser` and `node` entrypoints (`.`, `./browser`,
  `./node`).
- [`@heygrady/worker-pool`](packages/worker-pool/README.md): Runtime-agnostic worker pool with
  structured errors, fair owner scheduling, and crash quarantine.
- [`@heygrady/worker-rpc`](packages/worker-rpc/README.md): Runtime-agnostic typed RPC client and
  worker server with deadlock-free `batch()`, branded `withTransfer()`, channel multiplexing, lazy
  `startWith()`, and worker→main callbacks.

## Quick Start

```ts
import { WorkerPool } from "@heygrady/worker-pool";
import { createRpcClient } from "@heygrady/worker-rpc";
import { createWorker } from "@heygrady/worker-shim";

const pool = new WorkerPool({
  createWorker: () => createWorker(new URL("./worker.ts", import.meta.url)),
});
const rpc = createRpcClient(pool);

const result = await rpc.call("compute", { x: 42 });
await rpc.terminate();
```

## Development

```bash
yarn && uv sync
yarn fmt && yarn check && yarn test
```
