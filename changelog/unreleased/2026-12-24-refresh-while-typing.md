---
type: Fixed
summary: "Refresh still reads the page when you type in the search or open something meanwhile"
---

## What changed
- After `r`, Refresh or a change of your own, the page is read again. Typing in the search, choosing a filter or opening a record in that moment made Next drop that reading, and the page kept its old content. It is now asked for again.
- Several presses while the page is being read make one more reading, not one each.
- The two buttons that ask for outside values (feeds, pull request states) say "Refreshing…" until the page has really been read.
