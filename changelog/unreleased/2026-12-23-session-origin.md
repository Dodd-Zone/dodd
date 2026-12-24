---
type: Fixed
summary: "Session titles leave out the note T3 Code puts before a message, and tokens and passwords in them are masked."
---

## What changed
- Session titles leave out the note of T3 Code. Your own text in brackets stays.
- A Codex session whose first message is very long, for example one with a picture, was listed as "(empty session)".
- A message with one of the two Unicode line separators (U+2028, U+2029) was missing from a session's details and from the search.
- For people who build on Dodd: each session row now says who started it (`startedBy`) and where it ran (`ranIn`), and `GET /api/sessions` and the readers (`--by`) take `by=me|agents|all`.