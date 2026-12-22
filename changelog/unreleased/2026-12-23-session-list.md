---
type: Added
summary: "One list over the sessions of Claude Code, Codex, T3 and the jobs, with a search over what was said — the groundwork for the new Sessions page; today's page stays as it is."
---

## What changed
- `GET /api/sessions/list` gives one list, newest first, with the subagents of a session below it. It filters by source, project, active or past, and by who started the session, and it searches what you and the agents wrote. Without `by` it shows your own sessions.
- A search answers at once, also while the index is being built, and says how many sessions it has searched.
- A folder or a file that can't be read is named, and the rest is shown. A session that lies in two folders shows the copy written last. Without SQLite the list works and says why the search doesn't.
- `GET /api/sessions?detail=<where>:<id>` opens a session or a subagent by its address, with its task, project, mission, session log and parent.
