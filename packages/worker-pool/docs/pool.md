# worker-pool

Zero-dependency worker pool abstraction with dual runtime entrypoints:

- `.` resolves to `./src/browser.ts` under `browser`, `./src/node.ts` under `node`, and
  `./src/index.ts` by default.
- `./browser` targets browser Web Workers.
- `./node` targets Node `worker_threads`.

The pool implementation is added in follow-up work.
