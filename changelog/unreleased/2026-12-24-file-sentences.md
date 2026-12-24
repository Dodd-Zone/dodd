---
type: Changed
summary: "Jobs, Inbound and the log of the scheduler say in a sentence what is wrong with a settings, module or job file."
---

## What changed
- Jobs, Inbound and the scheduler's log say it as Versions and updates does: which file, which setting, and the line and column where the file is not valid YAML. Before, they showed the raw answer of the reader.
- When the space after a colon is missing (`{ name:value }`), the sentence says so, and the check of a pack does, too.
- The scheduler's log has one line for each job or module that isn't loaded: its name, its file and the reason. `jobs start` on its own gives the line and column, and System > Jobs has the reason.
