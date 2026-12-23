---
type: Changed
summary: "A task opens in a new panel and at an address of its own: change it in place, tick its checklist, and nothing typed is lost."
---

## What changed
- Title, status, owner, priority, due date and project of a task are changed where they stand, beside the list and at `/tasks/<id>`. Two quick changes both arrive, and a change never replaces what somebody else has written meanwhile without saying so.
- The panel shows the checklist, the linked mission, roadmap steps and project, the sessions with their titles, who is working on it now, and whether its files are still there.
- Typed notes and comments stay in the browser until they are saved, sent or discarded, also after closing and a reload.
- Delete can be undone from the message, and a deleted task can be restored at its address.
- An agent's task can be read and commented, but not changed or deleted, in the dashboard and through `PATCH` and `DELETE /api/tasks/:id` (403). Agents change their tasks through the MCP tools and the command line as before.
- A priority is written "P1" everywhere, also as the name of a group.

## Upgrade steps
- **Automatic:** Notes that were typed and not saved before the upgrade open in the new form, and on an agent's task as "Typed and not saved", to copy or discard.
