---
type: Fixed
summary: "Looking up a task by its key (like WEB-12) no longer opens every task file each time, so it's quicker with many tasks."
---

## What changed
- The first look-up by key after a start still reads every task. After that, Dodd opens only the file it finds, and reads
  every task again only when that file has another key by now or no task with the key is remembered.
- A key you changed by hand a moment ago is still found at once.
