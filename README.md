# worker-tools

TypeScript libraries for worker pools and typed RPC across browser Web Workers and Node
`worker_threads`.

## What is here

```text
packages/
  worker-pool/     Zero-dependency worker pool (browser & Node)
  worker-rpc/      Typed RPC layer over @heygrady/worker-pool
.agents/skills/    the vibes skills (links into node_modules)
.devnotes/         board, tracks, tickets, log, projects
.changeset/        versions, kept by the post-commit hook
.githooks/         vibes-hooks: format staged files, quiet gates
```

Each workspace has a README, `src/`, `tests/` mirroring `src/`, and `docs/` (the spec the tests
check). Agents start at [AGENTS.md](AGENTS.md).

## Setup

Install the Vite+ global CLI, which manages Node and Yarn from `.node-version` and
`packageManager`, and [uv](https://docs.astral.sh/uv/):

```bash
curl -fsSL https://vite.plus | VP_NODE_MANAGER=yes VP_YARN_MANAGER=yes bash
yarn && uv sync
yarn check && yarn test
```

The shared tools and skills are the published `@heygrady/*` packages (GitHub Packages, a private
scope: a token in `~/.yarnrc.yml` `npmRegistries` or `YARN_NPM_AUTH_TOKEN`; see the `gh-repo` and
`cross-repo` skills). `yarn pkg-doctor skills` links the skills into `.agents/skills`;
`yarn vibes-hooks install` turns on the commit hooks.

## Commands

`yarn fmt`, `yarn check`, and `yarn test`, with `:ts` and `:py` parts:
[AGENTS.md](AGENTS.md#commands) has the table and the focused-test forms.
