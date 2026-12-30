---
type: Fixed
summary: "A session's checkpoint no longer picks the wrong task when several task numbers came up in the session."
---

## What changed
- The task that is linked to the session now counts first, also when other task numbers came up in the session.
- Without a link, the checkpoint takes a task number only when there is just one. With several it takes none.
