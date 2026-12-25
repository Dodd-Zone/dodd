---
type: Fixed
summary: "A workspace move rollback keeps what was written since the move and checks everything before it changes anything."
---

## What changed

- `move-workspace.mjs --rollback` keeps a copy of every file that changed since the move, beside it, and names it
  before anything is replaced. It refuses while Dodd or an app that writes these files runs.
