---
type: Fixed
summary: "Dates written at night use your local day, and three quiet failures now show or clear up."
---

## What changed
- New missions, roadmaps and notes created from the dashboard were named and dated by the UTC day, so work started just after midnight could carry yesterday's date. They now use the local day of the machine that runs Dodd. The Pulse chart, the project pages, the Health page, the ages in Today's side panel and the date of an answer in a task's notes follow the same day. Existing folders keep their names.
- When a job's start couldn't be recorded, the run lock stayed behind and every other job was refused until it went stale. It is now released.
- When the checks before stopping a session ran out of time, the stop was allowed without a word. Claude Code and Codex now say that the work wasn't verified.
- `task_get` gave `claude --resume` for every linked session. It now gives each session its own agent's command, and lists the ones it can't tell in `resume_unknown`.
