---
type: Fixed
summary: "A stop with a damaged background claim stays a stop, and staging refresh refuses at once while a background start of the copy still runs."
---

## What changed

- `dodd stop` and `staging.mjs stop` with a claim file that cannot be read now also tell the background process,
  so it does not start Dodd again.
- `staging.mjs refresh` refuses before it copies anything while a background start of the copy waits to restart.
- When a restart finds a dashboard of the same workspace that it did not start, the note says that, not "another program".
