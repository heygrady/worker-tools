# @heygrady/worker-rpc

Typed RPC client and worker server over `@heygrady/worker-pool`.

## Features

- Typed `WorkerRpc<TApi>` client (`call`, `send`, `map`, `batch`, `broadcast`, `startWith`, `on`).
- Deadlock-free `batch()` fan-out (chunks dispatched independently through `acquire`/`release`).
- Symbol-branded `withTransfer(payload, transfer)` envelopes that never collide with user objects.
- Automatic per-client channel multiplexing so multiple clients can share a single `WorkerPool`.
- Worker-side `serveWorker(handlers, options?)` with `autoReady`, built-in `RUN_BATCH`,
  `WorkerProtocolError` replies for unknown handlers, and worker→main callbacks.

## Usage

Worker (`math.worker.ts`):

```ts
import { serveWorker, withTransfer, type TransferEnvelope } from "@heygrady/worker-rpc";

export type MathApi = {
  add: (input: { a: number; b: number }) => number;
  doubleBytes: (buf: ArrayBuffer) => TransferEnvelope<ArrayBuffer>;
};

serveWorker<MathApi>({
  add: ({ a, b }) => a + b,
  doubleBytes: (buf) => {
    const view = new Uint8Array(buf);
    for (let i = 0; i < view.length; i += 1) view[i] = (view[i] ?? 0) * 2;
    return withTransfer(buf, [buf]);
  },
});
```

Main thread:

```ts
import { WorkerPool } from "@heygrady/worker-pool";
import { createRpcClient } from "@heygrady/worker-rpc";
import { createWorker } from "@heygrady/worker-shim";
import type { MathApi } from "./math.worker.ts";

const pool = new WorkerPool({
  createWorker: () => createWorker(new URL("./math.worker.ts", import.meta.url)),
});
const rpc = createRpcClient<MathApi>(pool);

const sum = await rpc.call("add", { a: 2, b: 3 });
const results = await rpc.batch("add", [
  { a: 1, b: 1 },
  { a: 2, b: 2 },
]);

await rpc.terminate();
```
