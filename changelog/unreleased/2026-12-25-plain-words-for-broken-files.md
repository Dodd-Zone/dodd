---
type: Fixed
summary: "A typo in `dodd.config.yaml` no longer blocks `dodd stop`, and a full disk no longer ends `dodd update` halfway"
---

## What changed

- `dodd stop` and `dodd status` work with a `dodd.config.yaml` that can't be read. The other commands name the file, and say that `dodd doctor` names the line.
- `dodd update` goes on when its log can't be written (full disk, read-only folder), and says at the end that the log is short. Before, it stopped with a stack trace, with the dashboard possibly down. On Windows it ends before it stops anything when the temp folder can't be written, and says so.
- A missing program is named in a sentence.
- When the release to roll back to is gone from this computer, `dodd rollback` prints the command that downloads it again.
