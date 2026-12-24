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

Repaired:
- A one-line note filed as another kind (a learning, a mission) lost its text, and every such note its properties. Now the
  title, the text and the properties go along, and the note itself is kept under **Processed**. A note that can't be read
  is not filed.
- When a note could not be removed from the Inbox, each further **Create** made the task once more. Now it is found again, and
  a message says that the note is still there.
- Renaming a note looked failed when one of the documents that link to it could not be written. The note is saved, and a
  message names those documents.
