---
type: Changed
summary: "Sessions is one list of the sessions of Claude Code, Codex, T3 Code and the jobs, with yours first, a search in everything that was said, and what agents started behind a filter."
---

## What changed
- **One list.** The switch between Claude Code and Codex is gone: the sessions of both stand in one list, newest first, together with those of T3 Code and the runs of jobs. The filter Where shows one of them.
- **Your own sessions first.** The list begins with the sessions that you started. "Started by" shows those of agents, or all.
- **Search.** What you type is found in everything that you, the agent or its subagents said, and the place stands under the title. While older sessions are still being read for the search, a line says how many are done.
- **A row** has the project and the task's key, when something last happened, how long the session was worked on, and whether it works now. "2 subagents" unfolds the agents that it started.
- **New filters**: Project (from the task or the mission) and Status (Working now, Past). Everything you choose is in the address, so a link or a reload shows the same list.
- The list reads itself again every minute while you look at it.
- A folder of session logs that can't be opened, and a listed transcript folder that is missing, are named instead of left out without a word.
- **Gone from this page:** the Kind filter, the strip about untracked sessions, and the buttons that link a session to a task, make a task from it or dismiss it. `dodd_brief` and Needs you still count untracked sessions, now only those that you started, and an agent links its session with `task_link_session`.
- **Sessions of Antigravity** had a tab of their own and are on no page now. Their files and `GET /api/sessions?agent=antigravity` stay as they are.
- Old links to `/sessions/codex`, `/sessions/claude` and `/sessions?id=` still lead to the right place.
- In @dodd/ui a toolbar may have four controls, the order counted as one. It was three filters and the order.

## Upgrade steps
None.
