---
type: Fixed
summary: "The guard follows a list of `find` through `grep -v` and into a loop that deletes folders"
---

## What changed

- `grep -v` with plain names between `find` and `xargs rm` or `mv` no longer hides what is still on the list. One that takes the state folder out passes now, when the `find` lists only what lies in the workspace.
- A loop with `rm -r` or `mv` over the folders of a `find` is judged by all tests of the `find`.
- `Get-ChildItem | Remove-Item` without a folder is judged as with `.`: the list of the folder it runs in.
