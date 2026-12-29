---
type: Changed
summary: "Dodd starts Windows PowerShell and gh in one fixed way."
---

## What changed

- On Windows, Dodd starts Windows PowerShell by its full path in the Windows folder. On macOS and Linux nothing changes.
- When Dodd asks `gh` for the token of an account, or for something that names its repository, `gh` always starts in the same folder.
- `docs/widget.md` says what `stop.ps1` of the Health Widget pack needs from the pack's next version on: `-Workspace <path>`, or `-All` for every widget.
