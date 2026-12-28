# Changesets: hand-written overrides

`vibes-publish` (vibes-repo `packages/publish`) versions every package from git history: its
conventional commits since its `<folder>@<version>` tag ([ADR 0003](../docs/decisions/0003-versions-from-git-history.md)).
Nothing is kept here per commit, and the changesets CLI is not used.

A file here is an override, in the changesets format, for any language: going to 1.0.0, forcing
a bump, or a release note for the CHANGELOG.

```md
---
"@heygrady/publish": major
---

The 1.0.0 release: the version API is stable.
```

The version step applies it and removes it. `yarn vibes-publish status` shows the next versions.
