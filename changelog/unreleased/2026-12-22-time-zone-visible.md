---
type: Fixed
summary: "A job in a time zone Dodd doesn't know never keeps the scheduler from starting, and its details on System > Jobs say why it doesn't run."
---

## What changed
- A wrong `timezone` saved in `dodd.config.yaml` for a job that runs every second week, while the scheduler starts and catches up another job, stopped the start. Now that job is left out and the others run.
- The job's details show the reason also when the wrong zone or schedule is in the job's own definition. Before, only one set in the workspace was shown.
- A job that is off its schedule no longer shows a next run. A run that is already late still shows how late it is.
