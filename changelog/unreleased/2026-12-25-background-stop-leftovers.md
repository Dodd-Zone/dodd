---
type: Fixed
summary: "A stop with a damaged background claim stays a stop, and staging refresh refuses at once while a background start of the copy still runs."
---

## What changed

- `dodd stop` and `staging.mjs stop` with a claim file that cannot be read now also tell the background process,
  so it does not start Dodd again. When they cannot make sure that it is off (for example during a restart that
  is under way), they name the file, say so and end with an error.
- `staging.mjs refresh` refuses before it copies anything while a background start of the copy waits to restart,
  or while its claim cannot be checked.
- When a restart finds the port taken, the note says by what, as far as that is known.
