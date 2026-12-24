---
type: Changed
summary: "The Jobs list groups jobs by source and purpose, says in words when each runs, and reads itself again every minute."
---

## What changed
- System > Jobs is a new list: one line for each job with what runs it, its state, its schedule, its next run and its last ten runs.
- Schedules are in words and at the time they are in your workspace. A job that is kept in UTC no longer needs converting.
- Agent jobs say that they spend tokens.
- Status, source, runner and search are in the address. Old addresses, also `/pulse`, lead to the new ones.
- The page reads itself again every minute while it is visible. If the dashboard does not answer, or was updated, nothing is loaded until you click.
- Pause all jobs asks first and says what happens to runs that fall due. Resume names the jobs with a missed run.
- Alerts say in plain words why no job starts, and which jobs have a schedule that can't be used.
- A run where a tool was refused to the agent now reads "Check result" instead of "Degraded".
- The brief lists a job that failed three times or more in a row by the same rule as the number of failing jobs: once a run was skipped after them, it is no longer listed.
- Job definitions that can't be read are named above the list. If the run history can't be read, the jobs still show, with their groups and what they do.
- The columns for the last 30 days are gone from the list. The open job shows them.
