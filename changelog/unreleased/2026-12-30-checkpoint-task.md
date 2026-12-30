---
type: Fixed
summary: "A session's checkpoint takes the task that is linked to the session, not the first task number that came up in it."
---

## What changed
- The task that is linked to the session now counts first, also when other task numbers came up in the session. Of several linked tasks it is the newest open one. A session log without a named task is filed the same way.
- Without a link, the checkpoint takes a task number only when there is just one, and keeps it. With several it takes none.
