---
type: Fixed
summary: "Ctrl+C during `dodd update` no longer leaves the dashboard down, and an unfinished update says how to finish it"
---

## What changed

- Ctrl+C or a closed terminal ended `dodd update` without a word, with the dashboard stopped and the update half made. Now the update stops before the switch, or it brings the previous release back and starts the dashboard again. On Windows the running step ends first.
- After an update that was cut off, `dodd update`, `dodd rollback` and `dodd packs` print a command that works from any folder. The old one was found only inside the core's folder, and only showed a preview.
- `dodd doctor` names an unfinished update and the command.
- While another update still runs, Dodd says to wait for it, not to recover it.
- When the record of an earlier update can't be read, Dodd names the folder to move away. When another program only holds it, Dodd says to try again and to leave the folder alone.
