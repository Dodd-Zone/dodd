---
type: Fixed
summary: "A restart no longer says \"Restarted the dashboard\" when nothing runs."
---

## What changed

- `dodd update`, a restart and `dodd open` ask whether the dashboard's port answers. Very rarely the connection that asks reached itself, and that counted as the dashboard. It no longer does.
