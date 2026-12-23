---
type: Changed
summary: "The Inbox opens a note in the new panel — edit, process, archive and delete it there, and undo the last two."
---

## What changed
The open note of the Inbox stands in the panel that Tasks and Lessons have. Its text and title are edited in place, and
**Process** is a form in the panel: a task with a title and a project, or another kind of item, with a preview.
**Archive** takes an optional reason. After Archive and Delete the message offers **Undo**, and an archived note has
**Move back to the Inbox** and **Delete** (`POST /api/inbox/restore`, new). What is typed about a note stays in the browser
until it is sent.

The list shows a long first line whole instead of ending it with "…", says **Waiting** beside the other states when it
shows all notes, and keeps the pressed row under the mouse when the panel opens. The tab Inbox says how many notes wait.

**Process** at a note in the Library opens the note in the Inbox; the dialog of its own is gone.
