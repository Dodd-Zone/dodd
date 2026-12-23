---
type: Added
summary: "For people who build on Dodd: new addresses for the shared counts, for what waits and who works on it, and for Review, Health, project settings and feedback."
---

## What changed
- `/api/counts` answers with waiting, overdue, due today, open and failing jobs, in total and per project, with 14 days of history and the tasks opened, closed and done on each day (`docs/tasks-and-mcp.md`, "Shared counts"). It never waits for Inbound.
- `/api/ties` says what waits for you and which agents work, per project, mission and roadmap step: since when an item waits, who asked, and when an agent began. A source that can't be read is named, and the answer is marked partial.
- Both only read.
- Also new: `GET /api/review/queue` and `GET /api/review/item` for what waits in Review, `GET /api/health/content` for the checks of Knowledge > Health, `GET` and `PUT /api/projects/<KEY>/settings` for a project's settings, and `GET` and `POST /api/feedback`.
- `POST /api/decisions` also takes `references` (paths) and `sessions` (session ids) that a question rests on.
