---
type: Security
summary: "Session-id lookups read a log's frontmatter with a linear row scan."
---

## What changed
- `sessionIdsInHead` (`packages/lessons/src/session-roots.mjs`), which the session-continuity lookup, session tracking, the session-log tools and the plugin hooks use to find a log's session ids, no longer matches each frontmatter row with patterns whose cost grew faster than the row's length. It now reads the id key, the value and any trailing comment with plain string steps, so its cost is linear in the row. The ids it returns are unchanged.
- New `packages/lessons/src/session-ids.selftest.mjs`: a randomized equivalence check against the previous reader and a load-stable scaling check.

## Upgrade steps
- **Verify:** `node packages/lessons/src/session-ids.selftest.mjs` passes.
