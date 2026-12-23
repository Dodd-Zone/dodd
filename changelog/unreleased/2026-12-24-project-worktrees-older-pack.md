---
type: Changed
summary: "A project's Overview leaves the worktrees out when the installed Worktrees pack is too old to say whose they are."
---

## What changed
With a Worktrees pack that doesn't give the facts yet, the Overview of a project had a part "Worktrees" with only a
hint to update the pack. The part now stays away, as it does without the pack. `GET /api/projects/<KEY>/worktrees` still
answers `old`.
