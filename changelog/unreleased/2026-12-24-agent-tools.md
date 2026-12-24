---
type: Added
summary: "Agents can start a job and read its log, and create a mission or a roadmap, so you don't have to click for it."
---

## What changed
- Four MCP tools: `job_start`, `job_log`, `mission_create` and `roadmap_create`.
- A job that costs tokens starts only with `confirm_tokens: true`. A job that is switched off is not
  started. A started job does its own actions for real. Known shapes of credentials are masked
  in a job's log. The job tools need the
  dashboard of the workspace to be running.
- While `roadmap.yaml` can't be read, a step update or a sync writes nothing. Before, it could write an old copy in
  `streams/` and report success.
- A sync names a stream it can't write in `skipped` and goes on with the others.
- `task_get` no longer fails when some comments of a task can't be read: it returns the task and names them in
  `comment_problems`.

## Upgrade steps
- **After:** restart agent sessions that were open during the update, so they see the new tools.
