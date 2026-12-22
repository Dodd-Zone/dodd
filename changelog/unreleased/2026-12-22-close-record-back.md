---
type: Changed
summary: "Closing a record goes back to the page you opened it from — a task opened from a mission closes onto that mission."
---

## What changed
- ✕ and Escape go back to the previous page of the dashboard. A filter or search changed while the record was open is kept: the record is dropped on the spot. The same after a deep link, in a new tab, after another site, or in a browser without the Navigation API.
- In the Inbox and in Review's History, moving between records now replaces the history entry, so one Back returns to the list.
- New for the page rebuild, with no visible change yet: one module for filters in the address (`lib/filter-params.ts`) and a table of old Tasks addresses (`lib/tasks-redirects.ts`, not switched on).
