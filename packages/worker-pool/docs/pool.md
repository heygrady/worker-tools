# worker-pool

Runtime-agnostic worker pool built on `@heygrady/worker-shim`.

- Single entrypoint `.` (`./src/index.ts` → `./dist/index.mjs`).
- Zero `node:*` imports or conditional runtime exports; runtime adapters live in
  `@heygrady/worker-shim`.
