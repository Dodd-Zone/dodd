---
type: Fixed
summary: "The search on the Sessions page also finds a session by its name; after a rename, by the new one."
---

## What changed
- A search found only what was said in a session. A name given to it was no message, so the session didn't turn up
  under it.
- The words are now looked up in the name the list shows, too: every word in the name, each by its beginning. Of a long
  name, the first 240 characters that the list keeps count.
- Names need no search index, so they are found while it is still being built, too. Values that look secret are hidden in names as everywhere.
