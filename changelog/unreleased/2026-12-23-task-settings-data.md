---
type: Fixed
summary: "Saving Task settings no longer stops halfway when a task file is in use, and the server can tell how tasks use statuses, priorities and project labels."
---

## What changed

- Removing a status, priority or project moves every task that can be moved. The
  others are named in the answer, and saving once more moves them to the same place
  (`.dodd/tasks/pending-moves.json` keeps it; older versions ignore the file).
- A change someone else makes to a task during the save is no longer overwritten.
- A `settings.yaml` that may not be read is named instead of failing every task read.
- New: `GET /api/tasks/usage`, the numbers behind the redesigned Task settings and
  Projects pages. `PUT /api/tasks/settings` also answers `movedBy` and `notMoved`.
