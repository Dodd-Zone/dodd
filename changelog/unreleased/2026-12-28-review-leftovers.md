---
type: Fixed
summary: "A session log that can't be saved leaves no empty folder, and a failure below a bare \"Error:\" keeps its message"
---

## What changed
- When a new session log can't be written, for example because the disk is full, the folder made for it is removed again. Before, each try left one
  empty folder more, and the log then landed in `...-2`, `...-3` and so on.
- A failure whose first line is only a heading such as `Error:` is named with the line below it (`Error: odd message`), so different failures
  no longer count as the same one.
- `docs/shipping.md` says what the smoke check of a release writes into the staging copy.
- For maintainers: a pull request also runs the quick self-tests that import a user of a changed file.
