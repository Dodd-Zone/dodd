---
type: Fixed
summary: "Jobs: a link to a run opens that run with its log, however old it is, and the open job starts with one sentence"
---

## What changed
- A link to a run, for example from Activity > Feed, opens the job with that run first: when it ran, how it ended, its error and its log. Before, only the job opened, and a run older than the last 20 could not be reached. A run that is gone is named as such.
- `GET /api/jobs/<name>?run=<id>` now answers for a run of any age, returns it as `run`, and answers 404 when the job has no such run.
- The open job starts with one sentence; the long description stands in a fold below it.
- List and open job say the same: the state beside the name, the group, and the counts. Runs that never started, such as refused ones, are counted apart, so the numbers add up. The switch reads "Runs by itself: on" or "off".
- The list shows up to two lines of a job's description. With fewer than ten runs, the newest one stands under the newest runs of the other jobs.
- `/system?status=failed` leads to the filter "Failing".
