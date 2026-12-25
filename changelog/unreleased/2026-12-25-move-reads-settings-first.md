---
type: Fixed
summary: "Moving a workspace no longer stops halfway at a Claude settings file that isn't plain JSON."
---

## What changed

- `move-workspace.mjs` moved the folders and then stopped when `settings.json` or `.claude.json` held a comma too many or
  began with a byte order mark, which Windows PowerShell writes. It reads these files first now. One that is no valid JSON
  is named and nothing moves. A byte order mark is kept.
