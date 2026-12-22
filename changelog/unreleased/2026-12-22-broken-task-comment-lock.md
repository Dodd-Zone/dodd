---
type: Fixed
summary: "One broken task file no longer hides every task, and comments written at the same moment are all kept."
---

## What changed
- A task file with a formatting error, such as a Git conflict, made the whole task list fail, and an empty or cut-off one was shown as a normal task and could be written over. It now shows as one open task named "Broken task file: <file>" with the reason, in the dashboard, the brief and `task_list` (`broken`). The other tasks load as usual, and Dodd won't change the file until you repair it.
- A broken file in the trash no longer stops new tasks from getting a key.
- Two comments added to one task at the same moment could leave only one. Adding a comment now takes the task write lock. If another write holds the lock for too long, the comment is refused with "try again" instead of getting lost.
