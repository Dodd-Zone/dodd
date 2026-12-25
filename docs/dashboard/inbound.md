# Inbound `/inbound`

What comes from outside: review requests, issues, messages. The core brings no source; a pack adds one ([modules-and-packs.md](../modules-and-packs.md)). Nothing you do here changes anything at the source.

- **Groups:** one per source, with its age and whether it was read whole, in part or not at all. After a failed fetch the rows from before stay.
- **Make a task** copies the record: title, text as a quote (up to 2000 characters), link and project. Two presses give one task; after that the record shows the task and its status.
- **Archive in Dodd** hides it until the source shows newer activity (then it is **Returned** for three days). **Undo** and **Restore** bring it back.
- **Open in Review** is there when the record asks for a decision.
- **Keys:** j and k step, e archives or restores, o opens it at the source.
- **Address:** `q`, `source`, `status` (Active first, Returned, Archived), `filter`, `record`.

**For programs:** `GET /api/inbound` names each row's `task`; with `tasksUnread` a `null` there may be wrong. `POST /api/inbound/promote` makes the task, only from the dashboard's own page (403 `browser-only`); a program uses `POST /api/tasks`. The task's `source` is `inbound:<source>:<key>` (a hash for a long key), and that is what ties the two together.
The archive is `.dodd/inbound/archive.json`. While that file can't be read, nothing is written over it, and archived records show as open.
