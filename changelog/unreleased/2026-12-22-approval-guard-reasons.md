---
type: Changed
summary: "The approval guard also covers the pack trust record — it asks before an agent changes the record or runs `dodd packs trust ... --write`."
---

## What changed
- The approval guard asks before an agent writes, moves or deletes `dodd.packs.trust.json` or runs `dodd packs trust ... --write`. The preview, reading the file and `dodd packs untrust` don't ask. Codex can't ask, so there the call is blocked with the same text.
- For `dodd packs lock` and `dodd packs trust`, the guard also reads `--ws` and `--core` before the word and a command that goes on in the next line.

## Upgrade steps
- **After:** start a new Claude Code, Codex or Antigravity session, so that it uses the updated guard.
