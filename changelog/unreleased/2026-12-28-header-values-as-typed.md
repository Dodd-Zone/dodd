---
type: Fixed
summary: "Values at the top of a file stay as they were typed when an inbox note becomes a mission or a lesson is edited — a phone number keeps its leading zero, and version 1.10 no longer becomes 1.1."
---

## What changed

- **Moving an inbox note to another kind** takes the lines of the note's header along as they are: numbers, quotes, comments, lists and fields without a value. Only the fields that the new document sets itself, the note's type and its title are written by Dodd. A comment in a header that has no other line to take along stays only in the archived note.
- **A lesson with an empty `guard:` or `recurrences:` line** is used like one without that line. Before, Dodd refused it.
- **The search of the dashboard** no longer fails when the summary of a document is a number, a time or a date.
- **Editing a lesson** (verify, merge, escalate) and pointing a memory at its lesson change only the lines of the fields they set. Before, `0105551234` became `105551234`, a very large number was rounded, and the indents and the spaces before comments changed.
