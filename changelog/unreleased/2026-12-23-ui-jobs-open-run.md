---
type: Fixed
summary: "Jobs: a link to a run opens that run with its log, however old it is."
---

## What changed
- A link to a run, for example from Activity > Feed, opens the job with that run first: when it ran, how it ended, its error and its log. Before, only the job opened, and a run older than the last 20 could not be reached. A run that is gone is named as such.
- For people who build on Dodd: `GET /api/jobs/<name>?run=<id>` now answers for a run of any age, returns it as `run`, and answers 404 when the job has no such run.
