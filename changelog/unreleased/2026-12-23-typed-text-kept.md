---
type: Fixed
summary: "What you typed is not lost or sent twice — a captured note, a comment on a task and the GitHub issue of an idea."
---

## What changed
- Capture keeps its text when it closes and over a reload, until the note is saved. If the answer to a save was lost, Capture looks in the Inbox for the note before it sends anything again.
- What you type while a note of the Inbox is processed stays with that note. It no longer shows up at the note that you open after it.
- A comment on a task whose answer was lost no longer comes back as "Not saved" although it stands in the list. The task is read again first, so it isn't sent twice.
- The GitHub issue of an idea is posted once. When it isn't known whether it was posted, the next press asks you to look on GitHub first and posts again only after you confirm (`proposals.mjs issue <cid> --again`).
