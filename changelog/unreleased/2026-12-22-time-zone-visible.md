---
type: Fixed
summary: "A job in a time zone Dodd doesn't know says so everywhere, and never keeps the scheduler from starting."
---

## What changed
- A wrong `timezone` saved in `dodd.config.yaml` while the scheduler starts and catches up another job stopped the start. Now that job is left out and the others run.
- A wrong zone in a job's own definition is shown as the reason that the job is off its schedule. Before, only a zone set in the workspace was.
- A job that is off its schedule no longer shows a next run. A run that is already late still shows how late it is.
