# worker-shim

Zero-dependency cross-platform browser Web Worker and Node `worker_threads` interface contract and
runtime shim.

- `.` resolves to `./src/browser.ts` under `browser`, `./src/node.ts` under `node`, and
  `./src/index.ts` by default.
- `./browser` targets browser Web Workers with zero `node:*` imports.
- `./node` targets Node `worker_threads`.
