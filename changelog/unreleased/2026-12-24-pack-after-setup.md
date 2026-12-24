---
type: Fixed
summary: "A pack can be added after `npx @dodd-zone/dodd setup` with `dodd packs install <id>`."
---

## What changed
- `dodd packs install <id>` worked only when the core was a Git clone. A core installed from a release
  now takes the pack's address from the catalog's trusted source. A foreign origin is refused as before.
- An install refused or failed before the switch removes the pack folder and the download it made,
  and so does a preview. What cannot be removed is named.
- The release is checked before its packages are installed, too.
- `dodd packs install` adds the pack to `moduleRoots` in `dodd.config.yaml` itself.
- `dodd sync claude-code --undo` changes nothing when a settings file is not valid JSON.
- `dodd sync` without a program, or with an unknown one, says what to type.
- `dodd rollback` after a newly installed pack no longer speaks of a move that did not happen.
- On Linux and macOS the way-back texts name `start.sh`, not `start.bat`.
- The README explains the "external CLAUDE.md imports" question and how to remove Dodd.
