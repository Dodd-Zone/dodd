---
type: Fixed
summary: "A number shared by two steps no longer updates the wrong one — and a Codex session no longer gets Claude's resume command."
---

## What changed
- `roadmap_step_update` with a number that two steps share changed the first one and could replace its note. It is now refused and names both steps.
- `task_get` gave `claude --resume` for a Codex session when a record wrongly named Claude Code for it. Such a record is now passed over: the session's log decides, and without one the session is listed in `resume_unknown`.
