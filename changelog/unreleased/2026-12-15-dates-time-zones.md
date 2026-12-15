---
type: Fixed
summary: "Impossible dates such as 30 February are refused, and the task inspector, Quick add, Inbox times and Sessions day groups all use the workspace's day and time zone."
---

## What changed
- Task dates must exist on the calendar: `2027-02-30`, `2027-02-29` and `2027-04-31` are refused with "not a real date" by Quick add, the task API, the MCP tools and the task schema, where they used to be saved and shown as the day they rolled over to (V60-46). A hand-edited file with such a date shows it as written.
- The task inspector and Quick add count today from the workspace's date, as the task list already did, so a browser in another time zone no longer shows "Due today" in the list and "1 day late" beside it, or saves tomorrow for `due:today` (V60-47). The root layout passes the workspace machine's time zone to the browser for this.
- Inbox capture times are shown on the workspace's clock instead of as UTC with the zone cut off, with the zone in the tooltip and the open note's heading (V60-59).
- Sessions are grouped by the workspace day they started on, with labels that name the date ("Today · 15 Dec", "Yesterday · 14 Dec", "Sat 12 Dec", then months), instead of rolling 24-hour windows over the last activity (V60-68).
