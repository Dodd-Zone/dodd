---
type: Fixed
summary: "A disk that is nearly full no longer turns a saved file into half a file."
---

## What changed

When the disk had little space left, the system could write only the first part of a file and report no error. Dodd then put that part in place of the old file and said "saved". Now it writes on until everything is there. If it can't, the old file stays as it was, nothing is left beside it, and you see that saving failed.

This covers every store that Dodd writes through its shared function: missions, settings, tasks, approvals, outcomes and the state backup.
