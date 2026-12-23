---
type: Added
summary: "A feed read that says who did what, with releases, review decisions, roadmap steps and started sessions."
---

## What changed
- `GET /api/feed` (docs/dashboard.md, "System"): the activity log, job runs, agents' sessions and installed releases
  in one list, with filters by type, project and who (me, agent, job) and paging that keeps every row once. Today's
  Activity page, Today and the MCP tool `activity_list` read what they read before.
- The activity log now says how a change came in: `via: "page"` for the dashboard's own page, `via: "mcp"` for a tool
  call. A job's script is recorded as `scheduler`, the jobs command line as `cli`, and a call of the dashboard's API
  without its page as `api` (these showed as "dashboard", so as you).
- New lines: a decision on a Review page, a question withdrawn without a numbered claim, a roadmap step that changed its status.
