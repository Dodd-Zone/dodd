---
type: Changed
summary: "Knowledge > Health is one list of what is structurally wrong, in the groups Needs you, Agents can fix and For information."
---

## What changed
- New check: broken links between files.
- Unread reports are listed after 7 days (before: 14).
- A row opens its check beside the list: what it means, who fixes it, and the affected items, each a link to where it is read or repaired.
- The open page follows what changes in `content/`, the list and the open check together.
- A check that could not run, or read only a part, says so, and the page names what could not be read. A check that finds nothing has no row.
- The Next steps page is gone, with "Make a task". Its address leads to Tasks, and `/library/knowledge` to Health. The old address `/library/health#health-knowledge` leads to the first check about lessons, known issues, session logs, saved knowledge or what each session loads that found something.
- The Repair button of a broken wiki-link is gone; an agent repairs a link when you ask. The routes `POST /api/links/repair` and `POST /api/next-steps/task` are removed.
- A file whose rights change is read again at once, on macOS and Linux. Before, pages could show the old state for up to 30 seconds. Health sees the same of a content folder when it is opened.
