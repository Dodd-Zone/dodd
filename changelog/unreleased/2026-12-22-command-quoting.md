---
type: Fixed
summary: "Status line and hooks work in folders with special characters in their names — Claude Code, Codex and Antigravity receive the paths and the wrapped status line command exactly as they are."
---

## What changed
- `claude-sync`, `codex-sync` and `agy-sync` quote paths with one shared helper, `quoteCommandArg` in `@dodd/core-lib/command-quote`. It writes each command for the shell that runs it: Git Bash for Claude Code and PowerShell for Codex on Windows, `cmd.exe` for Antigravity there, and a POSIX shell elsewhere. A folder with a dollar sign, a backtick or percent signs in its name works.
- On Windows with Git Bash, a wrapped status line command runs in Git Bash, as it did before Dodd wrapped it, so `$HOME`, `~`, backticks and a backslash before a quote work. A command that only works in `cmd.exe`, for example one with backslashes in a path without quotes, needs forward slashes.
- A second sync leaves the wrapped command as it is, also when the core's folder has an apostrophe in its name.
- For ordinary folders the commands stay the same byte for byte, so Codex keeps its trust in the hooks and doctor reports no change. For a folder with one of the characters above, the text of its hooks changes once.
- `move-workspace` handles a folder name with `&` when it makes the link at the old path. It refuses `--junction` for a path that another folder moves into before anything moves.
- `move-workspace --rollback` removes only the link. If a real folder has taken the link's place, it stops and changes nothing. A rollback that stopped halfway can be run again.

**What stays:** the agent-integration pack has its own copy of the sync scripts, which keeps the old quoting until the pack takes over this change. On macOS and Linux the core's own folder can't have a backslash in its name, because Node can't load a script from there. A workspace folder can.

## Upgrade steps
- **Optional:** if a folder name with a dollar sign, a backtick or a percent sign kept the hooks from running, run `dodd sync <host>` once. Codex then asks you to trust the changed hooks in `/hooks`. If a wrapped status line stayed empty, run `node <core>/ops/scripts/claude-sync.mjs --only statusline --undo`, then the same command without `--undo`.
