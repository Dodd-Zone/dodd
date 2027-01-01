---
type: Fixed
summary: "The checkpoint before a compaction reads the tasks folder once, not once for each task number"
---

## What changed
A session that named many tasks made the checkpoint list `content/tasks` once for every number, also when its task was already known.
It now lists the folder once at most, and the task files are not searched for the session when its task is known. The chosen task and
the home of the session log are the same as before.
