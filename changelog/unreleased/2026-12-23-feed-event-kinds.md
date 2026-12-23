---
type: Changed
summary: "A row of the feed read says what happened, to which record and what changed."
---

## What changed
- `GET /api/feed` (docs/dashboard.md, "System"): each row also has `event`, `ref` and `change`. Rows, ids, order, filters
  and texts are as before.
- The activity log records a withdrawn answer as `decision.withdrawn` (it said `decision.answered`) and a job switched
  off as `job.disabled` (it said `job.enabled`). An older Dodd shows both as plain lines.
- In the feed, a job's error keeps only the last name of each path. A note's row names and opens a note only when it
  is certainly that note; for lines already written, that is mostly the captures. Archived notes have no address.
- A row claims no more than the record shows: an older "answered" line can read as `decision.closed`.
- A damaged or refused log, task settings, project file, task, session log, roadmap (also a stream of one, or the
  mission that says its project), question or note is now named in `unread`.
  A task settings file that may not be read is no longer read as the defaults without a word.
