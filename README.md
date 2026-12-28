# worker-tools

TypeScript libraries for running managed worker pools and typed RPC across browser Web Workers and
Node `worker_threads`.

## Packages

- [`@heygrady/worker-pool`](packages/worker-pool/README.md): Zero-dependency worker pool with dual
  `browser` and `node` entrypoints, structured errors, fair owner scheduling, and crash quarantine.
- [`@heygrady/worker-rpc`](packages/worker-rpc/README.md): Typed RPC client and worker server over
  `@heygrady/worker-pool` with deadlock-free `batch()`, branded `withTransfer()`, channel
  multiplexing, lazy `startWith()`, and worker→main callbacks.

## Quick Start

```ts
import { createWorker, WorkerPool } from "@heygrady/worker-pool";
import { createRpcClient } from "@heygrady/worker-rpc";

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
