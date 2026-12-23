---
type: Added
summary: "The dashboard serves the shared numbers as GET /api/counts."
---

## What changed
`GET /api/counts` answers with waiting, overdue, due today, open and failing jobs, in total and per project, with 14
days of history (`docs/tasks-and-mcp.md`, "Shared counts"). It never waits for Inbound. No page uses it yet.
