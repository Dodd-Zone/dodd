---
type: Changed
summary: "The Jobs list groups jobs by source and purpose, says in words when each runs, and reads itself again every minute."
---

## What changed
- System > Jobs is a new list: one line for each job with what runs it, its state, its schedule, its next run and its last ten runs.
- Schedules are in words and at the time they are in your workspace. A job that is kept in UTC no longer needs converting.
- Agent jobs say that they spend tokens.
- Status, source, runner and search are in the address. Old addresses, also `/pulse`, lead to the new ones.
- The page reads itself again every minute while it is visible. Text you are typing in the open job stays.
- Pause all jobs asks first. If the dashboard does not answer, the page says so.
- Job definitions that can't be read are named above the list. If the run history can't be read, the jobs still show.
- The columns for the last 30 days are gone from the list. The open job shows them.
