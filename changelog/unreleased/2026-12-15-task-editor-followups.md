---
type: Fixed
summary: "Task editor: an old stored notes draft equal to the saved notes is dropped, a repeated save of saved notes is skipped, and a dropped Waiting on edit is announced."
---

## What changed
- A plain-text notes draft stored by v0.60.0 that equals the saved notes is dropped when the task opens, so it can no longer reopen the form later and overwrite notes an agent saved since.
- A notes save whose text already is the saved notes sends nothing. Pressing Ctrl+S and then leaving the task during a slow save used to send the same notes twice; the second save changed the task's revision, so the next Done hit a conflict and needed a second press.
- When a status change hides the Waiting on field while it holds an edit that did not save, the editor says the edit was dropped.
- End-to-end case `tasks.drafts` covers all three.
