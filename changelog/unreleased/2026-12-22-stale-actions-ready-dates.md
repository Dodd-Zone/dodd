---
type: Fixed
summary: "Owner actions for closed tasks and work planned for later no longer count as waiting or ready."
---

## What changed
- An owner action in a roadmap whose task is closed no longer counts as waiting on you. The Health page names it so it can be removed or pointed at an open task, and `roadmap_get` lists it in `staleOwnerActions`.
- An AI task scheduled for a later day no longer counts as ready for an agent, in the Ready scope, the Today and attention counts, and `task_list` with `ready_for_agent`.
- `roadmap_sync` writes every step linked to a closed task. When two steps shared a task and had no id, it changed only the first and still reported both.
- `roadmap_step_update` finds a step by its id or number, then by its task, then by its title. A name that fits two steps is refused and both are listed; before, it changed the first one.
