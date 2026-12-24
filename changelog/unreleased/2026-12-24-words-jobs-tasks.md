---
type: Changed
summary: "A task that can't be saved says why and what to do, a refused delete no longer separates a task from its comments, and the schedule editor names an hourly job as the list of jobs does."
---

## What changed
- When the system refuses to write a task, move it to the trash or back, or save the task settings, the message says the reason and the next step, for example "The task's file can't be written now, because Dodd isn't allowed to write there. Check that its folder can be written to, then try again." It no longer shows a code of the system or a path of the computer. So does the message after saving the task settings when a task could not be moved to another status or priority.
- A task and its comments move to the trash and back together. When the system refused one of the two files, the comments could stay behind, and the next delete could replace them. Now nothing moves in that case, and comments that were left in the trash earlier come back with the task.
- The schedule editor says "Hourly" for a job that starts on the hour and "Hourly at :05" for one that starts five minutes past, as the list of System > Jobs does.
- An old address of System > Jobs with the `filter` of a pack's list opens Jobs without it when that list is now on the pack's own page.
