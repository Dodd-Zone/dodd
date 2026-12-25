---
type: Fixed
summary: "Undoing a move inside content/ keeps what you wrote after the move."
---

## What changed

- `move-content.mjs --rollback` put the old text back over notes, tasks and queues that were changed after the move.
  Now each of them is kept beside the file, as `<name>.changed-since-move-<time>`, and named.
- It refuses while the dashboard runs, and when a folder stands at the old place again. Nothing is changed then.
