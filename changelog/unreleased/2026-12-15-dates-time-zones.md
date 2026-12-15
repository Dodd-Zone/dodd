---
type: Changed
summary: "Task writes refuse dates that are not on the calendar, such as 30 February, and the task inspector, date picker, Quick add, Inbox times and Sessions day groups use the workspace's day and time zone."
---

## What changed
- **For API and MCP clients:** `due` and `scheduled` must be real calendar days. `POST /api/tasks`, `PATCH /api/tasks/<id>` and the MCP `task_create` and `task_update` tools now refuse `2027-02-30`, `2027-02-29` or `2027-04-31` (400 / a tool error) with a message saying why ("use YYYY-MM-DD", "no month 13: use 01 to 12", "not a real date: February 2027 has no day 30"). These writes used to succeed and the date was then shown as the day it rolled over to (V60-46). A task file that already holds such a date still loads, shown as written, and a patch that does not touch the date still saves. Quick add refuses such a date with the same reason.
- The task inspector, the date picker's Today and Quick add count today from the workspace's date, as the task list already did, so a browser in another time zone no longer shows "Due today" in the list and "1 day late" beside it, or saves tomorrow for `due:today` (V60-47). The root layout passes the workspace machine's time zone to the browser for this; an unreadable `TZ` counts as UTC instead of failing the pages.
- Inbox capture times are shown on the workspace's clock instead of as UTC with the zone cut off, with the zone in the tooltip and the open note's heading. A captured date or time written without a zone is shown as written (V60-59).
- Sessions are grouped by the workspace day they started on, with labels that name the date ("Today · 15 Dec", "Yesterday · 14 Dec", "Sat 12 Dec", then months), instead of rolling 24-hour windows over the last activity (V60-68).
