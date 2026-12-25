---
type: Fixed
summary: "A workspace move rollback keeps what was written since the move, and two maintenance checks cover more files and folders."
---

## What changed

- `move-workspace.mjs --rollback` keeps a copy of every file that changed since the move, beside it, and names it
  before anything is replaced. It refuses while Dodd or an app that writes these files runs.
- The leak scan names a listed file that it could not read, and does not call the result clean.
- `upgrade.mjs` sees running processes also in folders whose names have other letters than Latin ones.
