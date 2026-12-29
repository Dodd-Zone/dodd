---
type: Security
summary: "The logs that Dodd writes and shows hide keys and passwords: the dashboard's own log, the logs of job runs, and those of an update"
---

## What changed

- The dashboard hides keys and passwords in its own log, also when it was started without the supervisor, and in its answers about an error that it did not expect.
- A job's log is shown without them, on the page and to agents. The file stays as the job wrote it, on your computer.
- The reason that the history keeps for a failed run has them hidden, from now on.
- The logs, the receipts and the status of `dodd update` and `dodd upgrade` have them hidden.
- Times, paths, short commit numbers, ids and ordinary errors stay as they are.
