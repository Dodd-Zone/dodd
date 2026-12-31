---
type: Fixed
summary: "A folder renamed only in upper or lower case, or replaced by a file, no longer stops the saving of your content — commit-content.mjs commits both cases now. Before, it ended with \"git restore failed\" and committed nothing at all, also none of the other files."
---

## What changed

- On Windows and macOS, a new file in a folder that was renamed only in upper or lower case (`Notes` to `notes`) is committed under the folder's committed spelling, as `git add` does it.
- A committed folder that was replaced by a file of the same name is committed as that.
- The secret scan reads what Git is about to commit, under Git's own names. A name that can't be read stops the run; before, it was passed over.

## Upgrade steps

None.
