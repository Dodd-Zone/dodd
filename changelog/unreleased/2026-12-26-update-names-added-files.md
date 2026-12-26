---
type: Fixed
summary: "The update also names the files you added to a pack's folder, not only the ones you changed, so that you can copy them out before a later update removes that folder."
---

## What changed

- `dodd update` lists added files in its warning about own changes in a pack. Installed packages (`node_modules`) and files that the pack's `.gitignore` leaves out are not listed.
- The guard for Dodd's own files reads shell commands more exactly.
