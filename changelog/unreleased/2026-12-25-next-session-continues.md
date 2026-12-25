---
type: Fixed
summary: "A new session continues at the right place: it sees the newest next step, also days later, and answers that no session has read yet."
---

## What changed

- `session_find` gives the log that was written last. Before, a summary hid a newer handoff in the same folder, with its
  next step.
- `dodd_brief` also names the next steps that summaries and handoffs of the last 14 days leave open, with their path.
  Before, a next step was gone from it 24 hours after the session. The handoff skill now saves that step where the brief
  finds it. A step is gone from the brief once a log says `complete`. When every task of its session is closed, the
  brief says so on the same line, and names the step for four more days.
- `dodd_brief` shows the newest next steps first. Two Codex sessions that started within a minute no longer count as one.
- `dodd_brief` names answers to questions and rounds that a session asked and none has read, for 14 days.
- A session that is linked to a task over the connection of Codex or Antigravity gets that program's command for
  reopening it, unless another session is at work on the task or the session is on record as another program's. The
  reopen command is offered only for a well-formed session id.
