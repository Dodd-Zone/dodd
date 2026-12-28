---
type: Fixed
summary: "Task comments and moved content keep their letters too when a file isn't saved as UTF-8, and a note in UTF-16 no longer makes a task twice."
---

## What changed
- A new comment on a task, and deleting or restoring a task, leave the older comments exactly as they were. In another encoding, such as
  Windows-1252, they lost letters like é or ü.
- `move-content.mjs` names a file that it would have to rewrite and that isn't saved as UTF-8, and moves nothing until it is.
- A note that isn't saved as UTF-8 is refused before a task is made from it. Before, the task was made, the note stayed in the Inbox,
  and with a note in UTF-16, another try after saving it as UTF-8 could make the task a second time.
- A note that an editor has just emptied while its task is written stays in the Inbox. Before, it was archived without its text. Processed again,
  it makes no second task, also when it is still empty.
