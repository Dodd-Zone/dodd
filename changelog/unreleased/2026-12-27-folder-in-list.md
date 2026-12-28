---
type: Fixed
summary: "A path that is already in a list of files and folders is no longer dropped without a word — a message says so, and a project's folder that was taken out elsewhere meanwhile is added again."
---

## What changed

- In a project's settings, **Add a folder** cleared the field and did nothing when the list on the page had the path, also when that list was older than what is stored. Dodd now looks at what is stored: the folder is added, or a message says that it already belongs to the project.
- In New task, **Files and folders** says that a path is already in the list.
