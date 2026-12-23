---
type: Added
summary: "For people who build on Dodd: a new read address lists and searches the sessions of all agents. The Sessions page doesn't use it yet."
---

## What changed
- `GET /api/sessions/list` gives one list of the sessions of Claude Code, Codex, T3 and the jobs, newest first, with the subagents of a session below it. It filters by source, project, active or past, and by who started the session, and it searches what you and the agents wrote. Without `by` it shows your own sessions.
- A search answers at once, also while the index is being built, and says how many sessions it has searched.
- A folder or a file that can't be read is named, and the rest is shown. A session that lies in two folders shows the copy written last. Without SQLite the list works and says why the search doesn't.
- `GET /api/sessions?detail=<where>:<id>` opens a session or a subagent by its address, with its task, project, mission, session log and parent.
- The search has an index of its own in `.dodd/cache/sessions-index/`. It is built only when a search needs it, is never in a backup and can be deleted at any time. Tokens and passwords are masked before a text is stored.
- A staging copy of the workspace no longer takes `.dodd/cache/` along.
