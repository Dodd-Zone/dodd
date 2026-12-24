---
type: Security
summary: "Programs that Dodd starts get only the secrets they need — jobs, services, the updater, git and gh no longer receive the others."
---

## What changed
- A job gets the secrets that its module declares in `requires.secrets` or names in its files, and those of the program it runs (Claude Code, Codex, git, gh). Before, it got every variable of the process that Dodd was started from.
- The dashboard, the scheduler and the updater get what an installed module names. The MCP server gets what packs with tools declare. A pack's service gets what its module names.
- What was kept back stands in the run's log and in the log of the role, by name and never by value.
- New optional setting `jobs.<name>.secrets` in `dodd.config.yaml`: names that a job needs although nothing in its module names them.
- `requires.secrets` in `dodd.module.yaml` is no longer only documentation. An existing module needs no change, because a name in its files counts as declared.

## Upgrade steps
- **Verify:** if a job misses a key that you set in the environment Dodd starts from, open its last run in System > Jobs. The log names what was kept back and where to add the name. Keys that a job reads from `.env` itself are not affected.
