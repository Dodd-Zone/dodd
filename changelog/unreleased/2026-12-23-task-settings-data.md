---
type: Fixed
summary: "A damaged task settings file is never saved over, and saving Task settings no longer stops halfway when a task file is in use."
---

## What changed

- Removing a status, priority or project moves every task that can be moved. The
  others are named in the answer with where they were to go; a save with the same
  `remap` moves them. Task settings and "Remove project" say when a task was left
  behind.
- A change someone else makes to a task during the save is no longer overwritten.
- A project that only gets a new name keeps its tasks.
- A `settings.yaml` that is damaged or can't be read is named. No save and no
  "Add project" writes over it, no task is made and no task changes project until
  it is repaired.
- For people who build on Dodd: `GET /api/tasks/usage` gives the numbers that Task
  settings and the project pages show. `PUT /api/tasks/settings` also answers `movedBy` and `notMoved`.

## Upgrade steps
- **After:** if Dodd now names `content/tasks/settings.yaml` as damaged, open it
  and repair it. Before, such a file was read as "no projects" or ignored.
