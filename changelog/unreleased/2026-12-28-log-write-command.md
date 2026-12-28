---
type: Added
summary: "`dodd log write` saves a session log when an agent has no connection to the Dodd MCP server."
---

## What changed

- `dodd log write --file <summary.md> [--task <id or key>]` writes a session log with the rules of the MCP tool `session_log_write`: the same folder, the same refusals and the same lock. It works with and without a running dashboard.
- A log that is there already is replaced only when the new text holds all of it, or with the version its writer has read: `--if-version <version>`. A checkpoint is always replaced. A refusal names the file and its present version.
- It ends with 0 only when the log was written. A refusal is one message on stderr.
- The skills `session-summary` and `handoff`, the instructions for agents, and the message about an MCP server that can't start name the command. The dodd plugin is 0.18.1.

## Upgrade steps

- **After:** start open agent sessions again, so that they load the dodd plugin with the new text of the skills.
