---
type: Fixed
summary: "For people who work on Dodd: the council queue job is no longer cut off in the middle when many pull requests wait — it ends in time by itself, and the next run goes on where it stopped."
---

## What changed
- A run of `council-queue-reporter` ends after 105 seconds at most, before the scheduler ends it after two minutes. A withdrawn approval goes first, then the groups without a status. A group it did not reach has the outcome `waiting`.
- One call that hangs no longer uses up the time of the other groups.
- `last-run.json` is also written while a run goes on. Its new field `unfinished` is the time that run began, or null once it ended. The other fields keep their meaning: `at` is the end of the last run that ended.
