---
type: Added
summary: "Rounds of questions, first part: where an agent's round and your answers are kept. Nothing to see yet."
---

## What changed
- Rounds are files beside the single questions, `.dodd/decisions/R-<id>.json`, with what you type and haven't sent in a file of
  its own. An older Dodd ignores them.
- The tools for agents (`round_ask`, `round_get`, `round_reply`, `round_withdraw`) are there and tested, and are switched on
  together with the page.
