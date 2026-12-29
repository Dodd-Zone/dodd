---
type: Changed
summary: "When Dodd can't tell if a dashboard still runs, the message names the file that blocks the start and says when it is safe to delete it."
---

## What changed

- `dodd start` and `dodd stop` keep their refusals. When the launcher that holds the workspace isn't seen running here, for example after a container was started again, one line follows with the file `.dodd/run/dashboard-owner.json` and the condition for deleting it.
- Who counts as running is unchanged, and Dodd deletes nothing by itself.
