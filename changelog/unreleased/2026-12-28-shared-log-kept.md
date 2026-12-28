---
type: Fixed
summary: "Two sessions that share one session log no longer replace each other's text — a save names the version it has read, or nothing is written."
---

## What changed

- `session_log_write` replaces a summary, handoff, learnings or interaction log only when the call names the version of the file it has read (`if_version`), or when the new text holds all of the old one, its frontmatter included. Before, the later save replaced the text of the earlier one, and lines typed by hand, without a word.
- Every save of these four logs answers with its `version`. A session that saves again passes it on and needs no extra step.
- A save that is refused for this reason writes nothing and names the file and its present `version`: the agent reads it, carries over what is still needed and saves again.
