---
type: Fixed
summary: "The log of the dashboard and of the scheduler says which file of a job, module or pack is not right, and where, without lines of the file."
---

## What changed

- A job or module that isn't loaded stands in the scheduler's log with its name, its file and what is wrong, on one line. The scheduler that runs without the dashboard says the place, and System > Jobs says the rest.
- An unknown tag in a file of a job, a module or a pack, or in the settings, no longer prints a warning. The file is read as before, and a damaged one is refused as before.
