# worker-tools

TypeScript libraries for running worker pools and typed RPC across browser Web Workers and Node
`worker_threads`, published under the `@heygrady/*` scope.
No remote: nothing is pushed.

## How work moves

- **Tracks and tickets.** A track is an area of work, not an agent: several agents may work one
  track, and one agent may touch several. `.devnotes/board.md` is open work at a glance, each
  track (`.devnotes/tracks/<track>.md`) has a Now saying what is in flight, the day's log is
  `.devnotes/log/<YYYY-MM-DD>.md`. A ticket lives in `.devnotes/tickets/open/`, moves to
  `closed/` when done or `parked/` when deferred, and is never deleted.
  `.devnotes/README.md` says how they work here.
- **Every task runs the `work-loop` skill**, from ticket to final report. The hot branch is
  `main`: `git add` and `git commit` are all you need. Big changes (a split, a move, a rename
  across the repo) are repo jobs: log `- REPO JOB: <what>, HH:MM, about N min.`, land it in
  small green passes, log it done.
- **Delegate the ceremony** and stay on the work: commits to a low-low agent ("Use the
  commit-everything skill to get everything committed using atomic conventional commits by
  package"), devnotes to a mid-low agent (`board-upkeep`, a short brief), wide reads and doctor
  passes to mid-low agents (Claude: Explore), narrowly briefed. Models: `delegate` skill, `rigs.md`.
- **Fix what you hold** (work-loop `references/hot-branch.md`): fix across domain lines or hand it to a subagent; coordinate only on hot files, big jobs, ceremony; `yarn fmt` is never a blocker. **In Rex** (`REX_BLOCK`)? read other panes with the `rex` skill, never type into them.
- **Commit hooks** (`yarn vibes-hooks install` once per clone) format what is staged and run
  check and the fast tests in seconds (`yarn test:changed`: only the tests the change reaches,
  TypeScript and Python); read their lines and fix the easy things.
- **Versions:** changesets are on (`.changeset/`) and the post-commit hook keeps them. Publish
  only through the `publish` skill; what a release does is `vibes.json` `publish`.
- **Commit scopes:** workspace folder names (`worker-pool`, `worker-rpc`), `repo` for root
  config and this file, `docs(devnotes)` for `.devnotes/`.
- **Diagnostics: on.** When a skill got in your way, end with a short report in
  the vibes-repo checkout's `.devnotes/reports/`, if you have one (`work-loop`, step 8).

## Skills

From `@heygrady/vibes-repo-skills`, linked into `.agents/skills/` by `yarn pkg-doctor skills`.

| Skill               | For                                                                      |
| ------------------- | ------------------------------------------------------------------------ |
| `work-loop`         | Every task: ticket and log, hot branch and repo jobs, check, finish      |
| `commit-everything` | The finish: whole tree, atomic conventional commits by package (low-low) |
| `board-upkeep`      | Tickets, board, track Now and today's log from a short brief (mid-low)   |
| `toolchain`         | Vite+, Yarn, uv, ruff, ty, pytest; the command contract; workspaces      |
| `code-organization` | Where code belongs, file size, entry files, imports, moving code         |
| `split-file`        | Breaking a file over the line into named modules, as a repo job          |
| `package-create`    | A new workspace on policy (`yarn pkg-doctor new`)                        |
| `package-doctor`    | A workspace on policy (`yarn pkg-doctor`, fixes, migrations)             |
| `test-doctor`       | Tests on policy; fast on every commit, slow and e2e as gates             |
| `delegate`          | Handing work to a subagent and overseeing it                             |
| `cli-feature`       | CLI tools and commands: gunshi (TS), cyclopts (Python), exit codes       |
| `publish`           | Version and release from the changesets                                  |
| `cross-repo`        | Packages across repos: link while developing, publish, bump, handoffs    |
| `agents-doctor`     | This file and any nested AGENTS.md on policy                             |

Uncommon tasks have optional skills that are not linked here (catalog: the README of
`node_modules/@heygrady/vibes-repo-skills/`): read the SKILL.md there, or
`yarn pkg-doctor skills --add <name>`.

## Toolchain

A hybrid monorepo: TypeScript in Yarn 4 workspaces with Vite+ (`vp`: oxfmt, oxlint, type
checks, vitest), Python in one uv workspace with ruff, ty and pytest. Every folder under
`apps/`, `packages/` and `tools/` is one or the other. The `toolchain` skill has the rest.

- Node 24 (`.node-version`), Yarn 4 (`packageManager`), Python 3.15 (`.python-version`).
- No root Deno: `vp check` type-checks and lints the TS. A package that needs WebGPU (or another
  web API Node lacks) may keep its own `deno.json` and a `deno test` script (`toolchain` skill).
- Python members build with hatchling (the skill's default is `uv_build`; either is fine).
- Repo decisions (kind, visibility, publishing, environments): `vibes.json` (toolchain skill,
  `references/vibes-config.md`). No package is used by another repo yet. `.yarnrc.yml` routes
  `@heygrady/*` to GitHub Packages (the token is user-level), so a repo made from this one can
  take them.

## Commands

Run from the repo root.

| Command             | What it does                                                                |
| ------------------- | --------------------------------------------------------------------------- |
| `yarn && uv sync`   | install node and Python deps                                                |
| `yarn fmt`          | fix everything auto-fixable; always safe                                    |
| `yarn lint`         | the linters alone (`lint:ts`, `lint:py`); `yarn fmt:check` the format check |
| `yarn check`        | the gate: vp check, ruff, ty, code-rules, pkg-doctor                        |
| `yarn test`         | the fast tier, both languages; `yarn test:slow` the slow tier (Python only) |
| `yarn test:changed` | only the tests the uncommitted work reaches, both languages (the hooks)     |

Each has `:ts` and `:py` parts (`yarn test:py`, `yarn check:ts`). While editing,
run the test you are working on: `yarn test:ts packages/worker-pool/tests/index.test.ts -t
"browser"`, or one package (`yarn test:ts packages/worker-pool`); `yarn test` is for the finish.
Per-package patterns: the `toolchain` skill.

The repo's own scripts: `yarn board` (writes `.devnotes/board.md`: each track's Now and the open
tickets), `yarn vibes-flow` (`--help`), `yarn vibes-hooks install` (hooks, once per clone), `yarn vibes:upgrade` (the consumer bump: `cross-repo` skill).

## Packages

Each domain is owned by one package (`code-organization` skill). Add a row with every new
workspace.

| Workspace              | Owns                                                                                      | May depend on                                  |
| ---------------------- | ----------------------------------------------------------------------------------------- | ---------------------------------------------- |
| `packages/worker-shim` | Zero-dependency cross-platform browser Web Worker and Node `worker_threads` shim/contract | —                                              |
| `packages/worker-pool` | Runtime-agnostic worker pool built on `@heygrady/worker-shim`                             | `packages/worker-shim`                         |
| `packages/worker-rpc`  | Runtime-agnostic typed RPC protocol and helpers over `worker-pool` and `worker-shim`      | `packages/worker-shim`, `packages/worker-pool` |

## Layout

```text
apps/       runnable apps
packages/   libraries, one domain each
tools/      repo scripts and CLIs
.agents/skills/<name> -> ../../node_modules/@heygrady/vibes-repo-skills/<name>
.claude/skills -> ../.agents/skills
.local/     gitignored cache, scratch and data (toolchain skill, references/storage.md)
.operator/  the operator's drop folder for agents: gitignored, processed then cleared (same reference)
```

No nested AGENTS.md files. CI is lean (`.github/workflows/ci.yml`; vibes-repo ADR 0004, `toolchain`
skill, references/ci.md): pull requests only, a light mode for notes-only changes, the TS and
Python tests the change reaches (`yarn test:ts --changed HEAD^1`, `yarn test:py:changed --base
HEAD^1`; the Python side is `vibes-test-impacted`, pinned as a git source, fetched with the
secret `VIBES_REPO_GIT_TOKEN`), a job timeout. There is no `release.yml`: `vibes.json` publishes by tags only. A repo
copied from this one keeps that shape and runs the CI contract, nothing more.

## Rules

- `@heygrady/worker-shim` keeps zero runtime dependencies and exports dual `browser` and `node`
  entrypoints (`.`, `./browser`, `./node`).
- `@heygrady/worker-pool` and `@heygrady/worker-rpc` remain pure and runtime-agnostic with single
  `.` entrypoints and zero `node:*` imports.

## Not Claude?

Codex, agy and other agents: the skills are in `.agents/skills/` and this file is your entry
point. When you first open this repo, add a line to today's log saying whether the skills loaded
for you. Nothing else is needed; there are no per-agent adapters.
