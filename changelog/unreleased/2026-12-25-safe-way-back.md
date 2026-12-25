---
type: Fixed
summary: "The leak scan names what it could not read instead of calling it clean, and the upgrade sees running processes in any folder."
---

## What changed

- The leak scan names a listed file, a file version in the history or a new folder that it could not read, and does
  not call the result clean. A file that is gone from the folder is searched in Git's index; a listed link is
  searched by the path it names.
- `upgrade.mjs` sees running processes also in folders whose names have other letters than Latin ones.
