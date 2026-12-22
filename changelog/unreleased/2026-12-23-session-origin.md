---
type: Added
summary: "The session lists tell your own sessions from those an agent started — each row says who started it and where it ran, and titles leave out the note T3 Code puts before a thread's message."
---

## What changed
- The Claude Code and Codex session readers add `startedBy` (`me` or `agent`) and `ranIn` (`t3`, `terminal`, `desktop`, `other` or null) to every row and to a session's details. `agent` means that T3 Code marked the session (another thread, a T3 schedule or T3 Code's tools sent its first message, or it continues a delegated thread), or that Codex recorded it as a subagent thread.
- `GET /api/sessions` and the readers (`--by`) take `by=me|agents|all`. The choice is made before the limit, in every folder. Without it everything is listed as before, so today's Sessions page shows the same sessions.
- A session's title no longer starts with the note T3 Code puts before a message. Your own text in brackets stays.
- Tokens and passwords in a session's title are masked, as in its tool calls.
- **Fixed:** a Codex session whose first message is very long, for example one with a picture, was listed as "(empty session)".
- **Fixed:** a message with one of the two Unicode line separators (U+2028, U+2029) was missing from a session's details and from the search.
