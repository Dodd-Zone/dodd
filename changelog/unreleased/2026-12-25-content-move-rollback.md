---
type: Fixed
summary: "Undoing a move inside content/ keeps what you wrote after the move."
---

## What changed

- `move-content.mjs --rollback` put the old text back over notes, tasks and queues that were changed after the move.
  Now each of them is kept beside the file that comes back, as `<name>.changed-since-move-<time>`, and named. For a move
  made by an older version, every file that it rewrote is kept once, changed or not.
- It refuses while the dashboard runs, when the folder has moved on since, and when another one stands at its old or its
  new place. Nothing is changed then, and the message says which folder is in the way.
- An undo that was cut off can be ended by the next one.
