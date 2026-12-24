---
type: Fixed
summary: "A pack can be added after `npx @dodd-zone/dodd setup` with `dodd packs install <id>`."
---

## What changed
- `dodd packs install <id>` worked only when the core was a Git clone. A core installed from a release
  now takes the pack's address from the catalog's trusted source. A foreign origin is refused as before.
- An install that fails no longer leaves its downloaded pack behind.
- `dodd sync` without a program, or with an unknown one, says what to type.
- `dodd rollback` after a newly installed pack no longer speaks of a move that did not happen.
- On Linux and macOS the way-back texts name `start.sh`, not `start.bat`.
- The README explains the "external CLAUDE.md imports" question and how to remove Dodd.
