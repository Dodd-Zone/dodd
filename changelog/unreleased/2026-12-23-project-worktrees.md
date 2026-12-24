---
type: Added
summary: "A project's Overview shows its worktrees (needs a current Worktrees pack)."
---

## What changed
A project's Overview shows up to five of its worktrees, with their branch, changed files, task and the session working in them.
"Show all" opens the rest in place. With an older Worktrees pack, or without the pack, the part is left out.

For people who build on Dodd: the facts a pack gives are described in `docs/modules-and-packs.md`, "Worktree facts".
`GET /api/projects/<KEY>/worktrees` reads them.
