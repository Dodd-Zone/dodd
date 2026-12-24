---
type: Changed
summary: "Jobs and Inbound say in a sentence what is wrong with a settings, module or job file"
---

## What changed
- Jobs, Inbound and the log used the raw answer of the reader. They now say it as Versions and updates does: which file, which setting, and the line and column where the file is not valid YAML.
- When the space after a colon is missing (`{ name:value }`), the sentence says so, and the check of a pack does, too.
