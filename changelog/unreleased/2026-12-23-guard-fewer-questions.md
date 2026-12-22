---
type: Changed
summary: "The approval guard asks less often about commands that only read files or name something in a text."
---

## What changed
- In Claude Code, reading the source of `dodd pack-grant`, listing the package folders and `dodd open` in the text of a here-document no longer ask only because a protected name stands in the command. In every harness, a wildcard in another dot-folder's name no longer asks. A command that can't be read with certainty asks as before.
- `dodd packs lock ... --write` that goes on in the next line now also asks inside a substitution or a here-document for a shell.

## Upgrade steps
- **After:** start a new Claude Code, Codex or Antigravity session, so that it uses the updated guard.
