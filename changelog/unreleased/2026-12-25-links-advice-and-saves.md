---
type: Fixed
summary: "Library Health finds a roadmap step's task by its key, and the first approval of lessons is explained where it is needed."
---

## What changed

- Library Health no longer reports a missing task for a roadmap step that names its task by key (`CSA-12`) or in lower case.
  The roadmap page always found it.
- Approving a single lesson before the current set was approved once now points to "Approve current set" on Review.
  Before, it named a migration that creates nothing.
- When Windows and WSL save a project's own data in one workspace at the same moment, the second save is refused, as it is
  on one system. Before, it took the other's lock over, because it couldn't see its process.
