---
type: Fixed
summary: "Words you wrote by hand stay: a line added to a task's file, a note that begins between two lines of ---, and two notes captured at the same moment."
---

## What changed
- Notes saved in a task's panel replaced what had been written into the file by hand meanwhile. Now the panel says that the task was changed elsewhere. `PATCH /api/tasks/:id` takes `ifValues` and answers 409 then.
- The same for agents: `updated` in the answers of `task_get`, `task_create`, `task_update` and `task_link_session` carries a mark of the task's properties and notes (`…Z#1f3a9c2e7b40`). Pass it back as `if_updated` as it is. A plain date is still taken.
- `task_update` refuses a field it doesn't know. Before, it left it out and reported success.
- An Inbox note that begins with words or a list between two lines of `---`, or with a line that ends in a colon, kept only what stood below them when it was renamed, archived or filed.
- Two programs that captured the same words at the same moment kept one note of the two. Capture now waits up to 2 seconds for its turn; after that the dialog keeps the text and asks to save again.
- A new note doesn't get the name of one that was archived or deleted the same day, so an old panel can't act on it.
