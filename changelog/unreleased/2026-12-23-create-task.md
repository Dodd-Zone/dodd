---
type: Changed
summary: "Create task opens a dialog with the fields of a task, and what is typed there stays until the task is made or you discard it."
---

## What changed
- The dialog has the title, status, priority, project, due date, labels, notes, files and folders, and links the task to a mission and to a roadmap step that has no task yet. It opens from the Tasks page and from the command palette. The rest, such as Planned for, Estimate and Waiting on, is set in the panel of the task, which opens by itself.
- The due date can be typed or picked from a calendar.
- What is wrong is said at its field. A save that is refused, closing the dialog and a reload keep what was typed; Cancel asks before it throws anything away.
- Whoever goes on to another page before a new task or a capture is saved stays there; the message offers to open it.
- The one-line form with `#label @PROJECT !p1 due:fri` is gone.
- `POST /api/tasks` takes `step`, the address of a roadmap step (`<roadmap>/<stream>:<step>`), and writes the task into it.
