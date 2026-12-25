---
type: Fixed
summary: "A stop that was in doubt counts as sure only when no background start of the workspace runs."
---

## What changed

- `dodd stop` no longer ends well after a doubt while a background start of the workspace is still alive.
- The docs say when `staging.mjs refresh` refuses and when `dodd stop` can fail.
