---
type: Security
summary: "Programs that Dodd starts get only the secrets they need — jobs, services, the updater, git and gh no longer receive the others."
---

## What changed
- A job gets the secrets that its module declares in `requires.secrets` or names in its files, and those of the programs it runs (Claude Code, Codex, npm, git, gh) with what their settings name. Before, it got every variable of the process that Dodd was started from.
- The dashboard, the scheduler and the updater get what an installed module names and what a feed or trigger in `.dodd/machine.yaml` uses. The MCP server gets what packs with tools declare. A pack's service gets what its module names.
- What was kept back stands in the run's log and in the log of the role, by name and never by value.
- If Dodd can't read a place that can name a secret, it hands the names on as before, and the log says why.
- New optional setting `jobs.<name>.secrets` in `dodd.config.yaml`: names that a job needs although nothing in its module names them.
- `requires.secrets` in `dodd.module.yaml` is no longer only documentation. An existing module needs no change, because a name in its files counts as declared.

## Upgrade steps
- **Verify:** if a job misses a key that you set in the environment Dodd starts from, open its last run in System > Jobs. The log names what was kept back and where to add the name. Keys that a job reads from `.env` itself are not affected.
