# .operator

The operator's drop folder: screenshots, pasted notes and other files made to show an agent
something. Agents may leave files here for the operator too. Gitignored except this README;
nothing here is a record, and nothing is committed or cited.

- **New file:** the operator mentions it, or an agent sees it at the work loop's start
  (`ls .operator/`). Anything not under `done/` is new.
- **Processed:** the agent lands its content in a ticket, a doc, the log or the archive (a
  durable image goes to a package's `docs/images/`), then deletes the file or moves it to
  `done/<YYMMDD>-<name>`.
- **Cleared:** any agent deletes `done/` files older than 14 days; an unprocessed file older
  than 30 days gets a log line asking the operator, never a delete.
- Never move these files into `.devnotes/`.

The full rules: the toolchain skill's `references/storage.md`, "The operator's folder".
