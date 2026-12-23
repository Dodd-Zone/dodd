---
type: Added
summary: "The dashboard can list the worktrees of one project, when the Worktrees pack gives their facts."
---

## What changed
`GET /api/projects/<KEY>/worktrees` (read only) returns up to five worktrees of a project with
their branch, changed files, task and the session working in them. It answers `off` without the pack and `old`
with a Worktrees pack that does not give the facts yet. What it could not read is named in `unread`,
also when a damaged setup means that no pack is seen. Contract: `docs/modules-and-packs.md`, "Worktree facts".
The Overview of a project's page shows them.
