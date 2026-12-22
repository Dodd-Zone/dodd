---
type: Changed
summary: "Closing a record goes back to the page you opened it from — a task opened from a mission closes onto that mission."
---

## What changed
- ✕ and Escape go back to the previous page of the dashboard. After a deep link, in a new tab, after another site, or in a browser without the Navigation API, they stay on the page and drop the record, as before.
- In the Inbox and in Review's History, moving between records now replaces the history entry, so one Back returns to the list.
- New for the page rebuild, with no visible change yet: one module for filters in the address (`lib/filter-params.ts`) and a table of old Tasks addresses (`lib/tasks-redirects.ts`, not switched on).
