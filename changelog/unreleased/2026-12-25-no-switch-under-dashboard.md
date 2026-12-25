---
type: Fixed
summary: "`dodd rollback` and the recovery of an update refuse while the dashboard runs, on whatever port"
---

## What changed

- With the dashboard on another port, `dodd rollback --yes` without `--port` switched the core under it. It now finds the port, refuses and names it.
- The recovery of an unfinished update did not look for a running dashboard at all. It now refuses in the same way.
- On Linux and macOS, an update that was finished but not yet recorded is now recorded by the recovery, as on Windows. Before, it was rolled back.
