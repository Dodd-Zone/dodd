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
  `knowledge_update_list`.
- **Ask for changes** keeps a note with a lesson candidate, an idea or a knowledge update and
  decides nothing (`POST /api/review/ask-for-changes`). Agents read it in `lessons.mjs queue`,
  `proposals.mjs list` and `show`, and the two MCP tools; `dodd:improve` and `dodd:maintain` act on it.
- **Reject several** rejects up to 50 lesson candidates and ideas with one reason
  (`POST /api/review/reject-several`). One that changed or was decided meanwhile stays and is named.
- Rejecting one lesson candidate now keeps its reason too. A decision made with a click in the
  dashboard is stored with `decidedBy: "me"`.
- A reason or a note has at most 800 characters; a longer one is refused with a sentence. The reason
  for rejecting an idea had no limit before, also on the command line (`proposals.mjs reject --note`).
- These three take only a click on the dashboard's own page. No MCP tool can do them.
- An older Dodd ignores the new fields. It shows a declined update as unavailable and never applies it.
