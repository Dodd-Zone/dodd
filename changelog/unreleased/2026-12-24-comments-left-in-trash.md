---
type: Fixed
summary: "Tasks: comments that an earlier version left behind in the trash when it restored a task are shown on the task again."
---

## What changed
- Up to 0.65.0 a restore could bring a task back without its comments when the system refused the second file. They
  stayed in `content/.trash/tasks/comments/` and were not shown. The dashboard and the MCP tool `task_get` read them
  from there now, before the later ones and each once. Nothing is written: the next time the task is deleted or
  restored, the two files become one, as before. If a file of
  comments can't be read in full, the page of the task names it, also when it is the one in the trash.
