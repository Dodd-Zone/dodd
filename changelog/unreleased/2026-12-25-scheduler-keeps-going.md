---
type: Fixed
summary: "One stuck or killed run no longer stops all scheduled jobs."
---

## What changed
- macOS and Linux: a job whose helper leaves its process group and keeps the output open was "running" for ever, and no other
  job started. Now it ends about a second after its timeout, and the run says that a process may still be running.
- A job that prints without end could crash the scheduler. Of each stream at most 32 million characters are kept, its start
  and its end, and the log says when something was cut.
- A disk that was full for a few seconds ended the running job. Now the scheduler goes on and says it once in its log, and
  a heartbeat that couldn't be written leaves no temporary file in `.dodd/run`.
- `lessons-intake` and `proposals-intake` failed every night after one was killed, until somebody deleted `queue.json.lock`.
  The next run takes the lock of a dead process away. A lock that an older version left still has to be deleted once by hand, and so has one whose
  process number now belongs to another program. Delete a `queue.json.lock.takeover` beside it too.
