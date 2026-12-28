---
type: Fixed
summary: "What you save in an editor while Dodd writes the same task, note or mission README is no longer overwritten."
---

## What changed

- Dodd looks at the file once more right before it replaces it. When a task or a note changed meanwhile, Dodd reads it again and puts its change into the new text. A change that was made from an older version is refused, as before.
- The same holds when a note is renamed, archived or taken back. When the status of a mission changes, the dashboard says that the README was changed at this moment and asks you to try again.
- A save in the very instant of the replacement can still be lost: no program can rule that out for a file that another one writes, too.
