---
type: Fixed
summary: "A session that names its task by key (such as ATLAS-1) gets its log under that task's mission — before, it went to the general mission."
---

## What changed

- `presence_set` stores the task's id when `task` is a key, in any letter case and with spaces around it. A key that no task carries, or that two
  carry, is refused with what to do, and nothing of that call is written. Ids and other text are stored as before.

## Upgrade steps

- **After:** restart open agent sessions, so their MCP server has the change.
