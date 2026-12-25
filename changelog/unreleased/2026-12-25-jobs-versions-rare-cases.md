---
type: Fixed
summary: "Jobs, Versions and Task settings say what is so and what to do in rare cases: a file in use, a full disk, a tool that can't be read."
---

## What changed

- Jobs of a pack no longer stand under Core for a while when `dodd.config.yaml` or a file of the pack was in use while the page was read.
- "Pause all jobs" that can't be saved says why and what to do. Its question no longer comes up late when the first reading of the page failed.
- Where only a prompt of Claude Code, Codex or T3 Code can't be read, the page says that all schedules are shown, without a "+" at the number. In a shared workspace the address of such a schedule no longer says that it was renamed or deleted.
- "Every hour at :05 on Mon, Fri" names its zone where that is another one than yours.
- Closing an open job right after a key in its schedule always asks before the change is lost.
- Versions: the button says "Restarting…" only after your yes, and an error without words says to try again.
- Task settings: when a task could not be moved because Dodd can't write in its folder `.dodd`, it no longer says that the task is damaged. When the tasks can't be listed after a save, the page no longer says "Could not save": the settings are saved, and it says that a task may still have what was removed. "Move" beside a status that is not in the list, and "Remove project", then say that it isn't known whether every task moved.
- A pack whose part for the dashboard fails to start is tried again after a minute or when its file changes, not every two seconds.
- Library: new names in the task settings show at once in an open Library.
- On a phone, the last ten runs of an agent job stand on one line.
