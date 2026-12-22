---
type: Security
summary: "Session logs stay in the mission they are meant for — session_log_write refuses a named home when the session already has a folder in another mission, and never writes through a link."
---

## What changed
- `session_log_write`: a folder that already records the session no longer replaces the `home` the caller names. If that folder is in another mission, the write is refused and the answer names the folder; without `home` the log still goes there. Before, a caller could replace the summary or handoff of any session whose id it knew, whatever home it named.
- Every folder from `content/` to the log file must be a real folder, checked before anything is created and again right before the write. A link is refused, whether it points outside `content/` or to another mission. `content/` itself may still be a link.
- A `home` that is not `missions/<mission>` is now refused also when the session already has a folder.

## Upgrade steps
- **Automatic:** `dodd update` restarts the dashboard, and with it the Dodd MCP server that sessions share.
- **After:** restart only the sessions that start their own MCP server (`--stdio`).
