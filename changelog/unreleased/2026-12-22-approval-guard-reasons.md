---
type: Changed
summary: "A question names every reason that applies — when several reasons apply to one call, the approval guard's question names all of them, and the guard also covers the pack trust record."
---

## What changed
- The approval guard also covers the pack trust record: it asks before an agent writes, moves or deletes `dodd.packs.trust.json` or runs `dodd packs trust ... --write`. The preview, reading the file and `dodd packs untrust` don't ask.
- A question names every reason that applies, each once and always in the same order. Reasons that are too long together are shortened, so that each one still says what it is about. A call with one reason has the same text as before. Codex can't ask, so there the call is blocked with the same text.

## Upgrade steps
- **After:** start a new Claude Code, Codex or Antigravity session, so that it uses the updated guard.
