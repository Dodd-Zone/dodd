---
type: Added
summary: "An agent can ask several questions at once: one row in Review, answered on one page, looked through and then sent."
---

## What changed
- New tools for agents: `round_ask`, `round_get`, `round_reply` and `round_withdraw`. `decision_ask` stays for a single question.
- A round is one row in Review, with "3 of 8 answered". Its page saves what you type, also over a reload and in a second window.
- "Take all recommendations" fills the open questions. "Look and send" shows everything before it goes, and you can send some now and the
  rest later.
- "Discuss before deciding" sends your note. The agent's reply appears under the question.
- A sent answer can be changed until the agent has read it. Dodd can't wake an agent, so the page copies a line for its thread.
- "Dismiss this round" closes a round that nobody needs any more.
- Only a press on the dashboard's own page can answer, send or dismiss.
