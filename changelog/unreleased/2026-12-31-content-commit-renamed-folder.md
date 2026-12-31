---
type: Fixed
summary: "A folder renamed only in upper or lower case, or replaced by a file, no longer stops the saving of your content — commit-content.mjs commits both cases now. Before, it ended with \"git restore failed\" and committed nothing at all, also none of the other files."
---

## What changed

- On Windows and macOS, the files of a folder that was renamed only in upper or lower case (`Notes` to `notes`) are committed under the folder's committed spelling. It stays one folder. With a letter that Git tells apart (`Übung` to `übung`) the folder is renamed in the commit too.
- A committed folder that was replaced by a file of the same name is committed as that.
- The secret scan reads what Git is about to commit, under the names in the commit. A name that can't be read stops the run; before, it was passed over.
- A run of the job in which only line ends differ, which Git converts anyway, no longer ends with an error.

## Upgrade steps

None.
