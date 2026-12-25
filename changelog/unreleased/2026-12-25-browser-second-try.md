---
type: Changed
summary: "Browser tests: one that fails by chance no longer puts a change out of the merge queue"
---

## What changed
- In a run of the merge queue up to three failed spec files run once more, alone, after all others. A file that passes then leaves a
  warning with its name on the run. In a pull request and on your machine a failed file stays red, as before.
