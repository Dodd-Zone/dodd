---
type: Changed
summary: "The start page is Overview: what waits, what is late, what comes up, how jobs and backups are doing, and what was finished since yesterday."
---

## What changed
- Four numbers with their last 14 days: decisions waiting, overdue tasks, tasks due today, failing jobs. Each leads to what it counts.
- Below them: the projects that need attention, what is due in the next 7 days, tasks opened and closed in 14 days, the health of jobs, packs and backups, and what was finished in the last 24 hours. What is new since your last visit is marked.
- The page follows changes by itself and says so when it could not be read for 5 minutes. A source that can't be read is named above the numbers, with Retry; the other parts stay. A number that may be too low has a "+" and says why.
- The page only shows and links. Questions are answered on Review, the plan for the day is on Tasks, and past sessions are on Sessions.
- Cards of packs (`contributes.overview`, and `today: true` of a package page) are no longer drawn on the start page. The packs' own pages and Inbound tabs stay.
- A record that is opened from another page, such as a task from Overview, gets the focus, as from its own list.
- An open task has its address on Tasks: `/?task=T-1` leads to `/tasks?task=T-1`, and `/today` to the start page.
