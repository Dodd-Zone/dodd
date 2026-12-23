---
type: Added
summary: "Decline, Ask for changes and Reject several for Review — a knowledge update can be closed without applying it, a note goes back to the agent, and one reason rejects up to 50 candidates and ideas."
---

## What changed
The routes and the data behind three choices of the next Review page. No page uses them yet.

- **Decline** closes a knowledge update for good without applying it, with an optional reason
  (`POST /api/knowledge-updates`, `action: "decline"`). It also works when a file changed since
  the proposal or is gone. A set of files is declined as a whole. The update then has the status
  `declined`, with the reason, in the lists and in the MCP tools `knowledge_update_get` and
  `knowledge_update_list`, and it still opens when its file is gone.
- An interrupted update of one file no longer gets stuck when Apply can't finish it, because the
  file changed since or is gone: Decline closes it and says that part of it may be written.
- **Ask for changes** keeps a note with a lesson candidate, an idea or a knowledge update and
  decides nothing (`POST /api/review/ask-for-changes`). Agents read it in `lessons.mjs queue`
  (held-back candidates with a note are printed there too), `proposals.mjs list` and `show`, and the
  two MCP tools; `dodd:improve` and `dodd:maintain` answer it once.
- **Reject several** rejects up to 50 lesson candidates and ideas with one reason
  (`POST /api/review/reject-several`). One that changed or was decided meanwhile stays and is named,
  and so is a rejection whose tracked outcome couldn't be written.
- `GET /api/review/history` lists declined updates too, with the reason, and says who decided and why where
  a rejection's store has it. The feed has a line for each declined update and each item of Reject several.
- After a crash in the middle of an Apply, the next Apply, Decline or Reconcile goes on by itself: the
  lock of a process that is dead for certain is taken over. Any other lock stays, and the message
  says what to do.
- `GET /api/review/queue` says when a module doesn't load as it should, because Inbound requests may be
  missing then, and when an interrupted update of several files waits for a file that can't be read.
- Rejecting one lesson candidate now keeps its reason too. A decision made with a click in the
  dashboard is stored with `decidedBy: "me"`.
- A reason or a note has at most 800 characters; a longer one is refused with a sentence. The reason
  for rejecting an idea had no limit before, also on the command line (`proposals.mjs reject --note`).
- These three take only a click on the dashboard's own page. No MCP tool can do them.
- An older Dodd ignores the new fields. It shows a declined update as unavailable and never applies it.
