---
type: Fixed
summary: "A session's checkpoint takes the task that is linked to the session, not the first task number that came up in it."
---

## What changed
- The task that is linked to the session now counts first, also when other task numbers came up in the session.
- Without a link, the checkpoint takes a task number only when just one names a task that exists, and keeps it. With several it takes none.
