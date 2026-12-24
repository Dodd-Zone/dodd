---
type: Changed
summary: "The scheduler's log says why a job isn't loaded in the same words as System > Jobs."
---

## What changed

- The scheduler's log has one line for each job or module that isn't loaded: its name, its file and the reason, in the same words as System > Jobs. A scheduler that runs without the dashboard gives the line and column, and System > Jobs has the reason.
- Files of jobs, modules and packs, and the settings, are read as before, and a damaged one is refused as before.
