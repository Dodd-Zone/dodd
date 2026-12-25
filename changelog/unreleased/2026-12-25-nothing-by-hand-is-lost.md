---
type: Fixed
summary: "Session logs and texts no longer disappear without a word: two sessions saving at once, a log with a long header, a field with a wrong name, a note that can't be read."
---

## What changed

- Two sessions that save under the same topic at the same moment both keep their log. Saves take turns, so one session that
  saves two logs at once gets one folder.
- A session log with a long header, or saved by an editor that puts a byte-order mark first, counts for its session. Before,
  the session was listed as unsaved, and its next log went into another folder.
- A session that saved its learnings first gets its other logs into the same folder.
- `task_create` and the tasks of `inbox_triage` refuse a field they don't know. Before, they left the text out and
  reported success, and `inbox_triage` archived the note.
- `inbox_list` names the notes it can't read, with the reason.
- A task can hold 500 linked sessions instead of 50.
