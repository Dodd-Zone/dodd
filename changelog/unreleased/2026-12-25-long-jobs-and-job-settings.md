---
type: Fixed
summary: "A job that may run longer than an hour keeps its lock while it runs, and a broken request no longer clears a job's switch or note."
---

## What changed

- A job whose `timeoutMin` is above 50 holds the run lock for its own limit and ten minutes for cleanup. Before,
  the lock was given up after 60 minutes, and a second job, or the same one again, could start beside it.
- `POST /api/jobs/<name>/enabled` and `/note` answer 400 when the body can't be read or doesn't name the field,
  and change nothing. Before, such a request deleted what was set. Only an explicit `null` (or an empty note) clears it.
  A `before` that is no text gets a 400 too; it was dropped, and the note was saved without the check.
  A script that cleared the switch with an empty body has to send `{"enabled": null}` now.
