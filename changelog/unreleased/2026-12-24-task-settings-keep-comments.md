---
type: Fixed
summary: "Saving the task settings keeps the comments, blank lines and key order of a settings.yaml that you edited by hand."
---

## What changed

- A save on Task settings, "Add project", "Remove project" and the folders of a
  project change only their own lines of `content/tasks/settings.yaml`. Before,
  each of them wrote the file new, without your comments and without top-level keys
  that this version doesn't know.
- A removed entry takes the comments that touch it along. A block of its own, with
  blank lines around it, stays. A renamed or moved entry keeps its comments.
- Windows line ends stay. The new text is read back before the file is written.
