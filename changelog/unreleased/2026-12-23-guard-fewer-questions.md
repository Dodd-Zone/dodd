---
type: Changed
summary: "The approval guard asks less often about commands that only write text or read files."
---

## What changed
- Saving a text with a here-document, reading the source of `dodd pack-grant`, listing the package folders and a wildcard in another dot-folder no longer ask only because a protected name stands in the command. A command that can't be read with certainty asks as before.
- `dodd packs lock ... --write` that goes on in the next line now also asks inside a substitution or a here-document for a shell.

## Upgrade steps
- **After:** start a new Claude Code, Codex or Antigravity session, so that it uses the updated guard.
