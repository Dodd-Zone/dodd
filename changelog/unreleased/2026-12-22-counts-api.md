---
type: Added
summary: "For people who build on Dodd: new read addresses `GET /api/counts` and `GET /api/ties`."
---

## What changed
- `/api/counts` answers with waiting, overdue, due today, open and failing jobs, in total and per project, with 14 days of history and the tasks opened, closed and done on each day (`docs/tasks-and-mcp.md`, "Shared counts"). It never waits for Inbound.
- `/api/ties` says what waits for you and which agents work, per project, mission and roadmap step: since when an item waits, who asked, and when an agent began. A source that can't be read is named, and the answer is marked partial.
- Both only read.
