---
type: Added
summary: "Two more facts per project for the next Projects page: tasks opened and closed on each of the last 14 days, and since when a working agent's session has a record."
---

## What changed
`GET /api/counts` gives each project's row the same `flow` as the whole workspace has: how many
tasks were opened and closed on each of the 14 days. Both now also say how many of the closed
ones were done, not dropped (`done`). `GET /api/ties` says when a
working session's record was first written (`startedAt`). It changes no file of yours, and no page uses it yet.
