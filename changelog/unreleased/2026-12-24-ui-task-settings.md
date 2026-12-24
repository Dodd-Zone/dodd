---
type: Changed
summary: "Task settings are one page for statuses, priorities, the default project and the trash, and what you typed there is no longer lost."
---

## What changed
- What you type on Task settings stays in this browser until you save or discard it, also after another page, a reload, a Restore or a slow save. Leaving asks nothing.
- Statuses and priorities show how many tasks use each one. Removing one that is used asks where its tasks go; for a priority that can be "No priority".
- A save goes in beside a change that was made elsewhere in another part, and asks when it was in the same one.
- Tasks with a status or a priority that is not in the list are named, with a button that moves them. Before, any save of the settings gave them the default status or took their priority, without a word.
- A Restore in the trash that fails says so beside the record.
- Projects moved out of Task settings: a project's name, description, color and folders are in its own Settings tab. The "About" link of a project without a `project.yaml` has no field any more; a stored one stays and works.
- For people who build on Dodd: `GET` and `PUT /api/tasks/settings` also answer `readAt`, the time the file was read.

## Upgrade steps
None.
