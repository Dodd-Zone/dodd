---
type: Added
summary: "The dashboard can list past updates — a read for the redesigned Versions and updates page."
---

## What changed

`GET /api/install/history?limit=` answers `{rows, total, lastCheck, unread}` from the receipts the updater and
`upgrade.mjs` already keep: one row per attempt with its last state, newest first (docs/dashboard.md, "Dodd status").
Nothing new is stored, and today's pages are unchanged.
A row's `reason` is a fixed sentence, never the receipt's own text.
