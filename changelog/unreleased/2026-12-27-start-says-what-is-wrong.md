---
type: Fixed
summary: "A start says in a sentence when the MCP server can't run because of its port, and what to do about a launcher that was edited."
---

## What changed
- With a `DODD_MCP_PORT` that can't be used (not a port from 1024 to 65535, the dashboard's own, one of 38472 to 38475 beside a moved dashboard), or a port that another program or another workspace's MCP server has, the dashboard starts as before. `dodd start`, `dodd status` and `dodd logs` now say that the MCP server does not run, why, and what to do. `/api/health` has a new field `roles.mcp.portProblem` with a fixed code.
- With a `start.bat`, `start.sh`, `open.bat` or `open.sh` that this Dodd does not know, or that can't be read, `dodd start`, `status`, `stop`, `open` and `update` name the file and say what to do beside the code. In JSON the sentence is in `reason`. The file is never changed.
- `dodd doctor` reports both.
