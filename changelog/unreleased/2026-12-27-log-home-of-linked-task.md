---
type: Fixed
summary: "Session logs of a task made in New task with a mission are filed under that mission — not under general."
---

## What changed
A task's link written as `[[missions/<name>]]` (what the New task dialog sends), `missions/<name>` or
`missions/<name>/README.md` now resolves to the mission. Logs already filed under `general` stay where they are.

## Upgrade steps
- **Optional:** move a log that went to `general` to its mission with `move-content.mjs` (docs/maintenance.md, "Moving content").
