# Devnotes

How work in this repo is tracked: the vibes standard's layout
(`~/projects/vibes-repo/skills/work-loop/references/devnotes.md`). Prose, not code; `vp fmt`
skips this folder.

```text
board.md                 open tickets at a glance, grouped by track
tracks/<track>.md        durable lanes of work: scope, now, proven-not-integrated, backlog
tickets/open/<id>.md     one file per ticket
tickets/closed/<id>.md   finished tickets (moved, never deleted)
tickets/parked/<id>.md   deferred by the owner, or an idea not yet scheduled
projects/<NN>-<slug>/    research and longer notes, linked from tickets
log/<YYYY-MM-DD>.md      daily notes
```

## Tracks

| Track  | What                                                                       |
| ------ | -------------------------------------------------------------------------- |
| `repo` | root config, toolchain, the standard, the example workspaces as a template |

## Ticket ids

`YYMMDD-<track>-<slug>`, e.g. `261106-repo-vibes-standard`; the date is the day it was filed.
The template is the one in the devnotes reference above.
