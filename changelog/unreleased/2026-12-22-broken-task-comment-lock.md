---
type: Fixed
summary: "One broken task file no longer hides every task, and comments written at the same moment are all kept."
---

## What changed
- A task file with a formatting error, such as a Git conflict, made the whole task list fail, and an empty or cut-off one was shown as a normal task and could be written over. It now shows as one open task named "Broken task file: <file>" with the reason, in the dashboard, the brief and `task_list` (`broken`). The brief and Today's Needs you name it too, since its due date can't be read. The other tasks load as usual, and Dodd won't change the file until you repair it.
- Adding a paragraph to a task's notes, or linking a session, right after the file could not be read for a moment no longer replaces what is in it.
- Saving on a task page that was opened while the file was broken or empty no longer replaces what you wrote when you repaired it: the page says the task changed and shows the saved version, with notes you typed kept beside it. The same holds for a hand-written task without `updated`.
- An answer to a question is added to the task's notes as they are at that moment, never to a copy read before.
- Notes with a zero byte in them are refused, since Dodd would then call the file broken.
- A broken file in the trash no longer stops new tasks from getting a key.
- Two comments added to one task at the same moment could leave only one. Adding a comment now takes the task write lock. If another write holds the lock for too long, the comment is refused with "try again" instead of getting lost.
