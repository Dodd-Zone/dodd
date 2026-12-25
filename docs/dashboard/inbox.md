# Inbox `/inbox`

Notes that you or an agent captured and nobody sorted yet, newest first. They are the files in `content/inbox/`; sorted ones are in `inbox/triaged/`, as *processed* (became something) or *archived* (became nothing).

- **Process** makes a task, or another kind of item. **Preview** shows it; nothing is written before **Create**. The same note never becomes two tasks.
- **Archive** puts it aside, with a reason if you like. **Undo**, or **Move back to the Inbox** on any later day.
- **Delete** moves it to the trash. A processed note is the record of what it became and can't be deleted here.
- **What you type** stays in this browser until it is sent, also over a reload.
- **A note that can't be read** (often a title with a colon and no quotes) is named above the list.

Address: `status`, `q`, `note`. Routes: `PATCH /api/inbox/note`, `POST /api/inbox/triage`, `/api/items/move-inbox`, `/api/inbox/archive`, `/api/inbox/restore`.
