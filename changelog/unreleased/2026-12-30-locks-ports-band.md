---
type: Fixed
summary: "Fewer locks have to be cleared by hand, and messages about a lock or a port that is taken say who has it and what to do."
---

## What changed

- A lock on the permissions of installed apps that a crash left behind is taken over when its process has certainly ended. One written by an older Dodd or in another container stays, and the message says when it is safe to delete it.
- The lock of the supervisor no longer blocks when another process has the number of the one that ended, for example after a container was started again. On Linux this also goes for the locks of the content index and of the project files; after a container or the computer was started again, once such a lock is a minute old.
- Most locks now also say on which computer or in which container their process runs. When that is a computer or a container with another name, and its number is in use here too, the lock stays. A supervisor keeps its lock as long as it writes its heartbeat; a start waits up to five seconds for that only when it can't tell otherwise.
- The messages about the locks of an install, an update, a release, the pack lock, the supervisor, the content index and the project files name the file and say when it is safe to delete it.
- When a Dodd MCP server has the port that the dashboard wants, or a Dodd dashboard has the port of the MCP server, the message says so instead of "another program", and names the setting for another port. The message about the port of the MCP bridge does that too.
- The Dodd band above the prompt asks the dashboard at the port in `DODD_DASHBOARD_PORT`; without it, at 38472 as before.
