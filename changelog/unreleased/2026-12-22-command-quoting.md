---
type: Fixed
summary: "Status line and hooks work in folders with special characters in their names — Claude Code, Codex and Antigravity receive the paths and the wrapped status line command exactly as they are."
---

## What changed
- `claude-sync`, `codex-sync` and `agy-sync` quote paths with one shared helper, `quoteCommandArg` in `@dodd/core-lib/command-quote`. A workspace at the root of a drive works, and so does a folder with a dollar sign, a backtick or a percent sign in its name.
- An existing status line command with a backslash before a quote keeps working after Dodd wraps it, and a second sync leaves the wrapped command as it is, also when the core's folder has an apostrophe in its name.
- One limit remains on macOS and Linux: the core's own folder can't have a backslash in its name, because Node can't load a script from there. A workspace folder can.
- For ordinary folders the commands stay the same byte for byte, so Codex keeps its trust in the hooks and doctor reports no change.
- `move-workspace` handles a folder name with `&` when it makes the link at the old path. `--rollback` removes only that link. If a real folder is there by then, it stops and changes nothing.

## Upgrade steps
- **Optional:** if a folder name with one of those characters kept the hooks from running, run `dodd sync <host>` once. Codex then asks you to trust the changed hooks in `/hooks`. If a wrapped status line stayed empty, run `node <core>/ops/scripts/claude-sync.mjs --only statusline --undo`, then the same command without `--undo`.
