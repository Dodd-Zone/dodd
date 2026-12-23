---
type: Added
summary: "The dashboard can list past updates — a read for the Versions and updates page."
---

## What changed

`GET /api/install/history?limit=` answers `{rows, total, lastCheck, unread}` from the receipts the updater and
`upgrade.mjs` already keep: one row per attempt with its last state, newest first (docs/dashboard.md, "Versions and updates").
Nothing new is stored, and no page changes yet.
A row's `reason` is a fixed sentence, never the receipt's own text.
