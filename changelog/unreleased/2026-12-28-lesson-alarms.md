---
type: Fixed
summary: "Fewer false alarms about lessons, memory links and handoffs"
---

## What changed
- A repeated failure of a tool that lessons aren't shown before, such as `Edit`, comes to Review as a lesson candidate without a trigger, and its text says so. Before, it got a trigger that could never fire. Candidates that wait already stay as they are.
- A repeated failure of a shell command in Codex gets the trigger `^Bash$`, the name that its hook gives. Before, its trigger could never fire.
- Accept no longer promises that agents get a lesson that has no trigger.
- Knowledge > Health no longer calls a memory name that a report of `maintenance-review` lists a broken link, in older reports too.
- Knowledge > Health no longer lists a session folder with a `handoff.md` as a session without a summary.
