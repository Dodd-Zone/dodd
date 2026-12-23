---
type: Changed
summary: "A project's Overview shows its worktrees only with a Worktrees pack that says whose they are."
---

## What changed
Without the Worktrees pack, and with one that is too old to give the facts, the Overview of a project has no part "Worktrees".
`GET /api/projects/<KEY>/worktrees` tells the two apart: `off` and `old`.
