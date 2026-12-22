---
type: Fixed
summary: "A click on a row always opens it on a slow load, and a roadmap no longer shows a merged pull request as open"
---

## What changed
**Rows:** when a page loaded slowly, typing in the search right after clicking a row dropped the click,
and clicking the same row again did nothing. The second click now opens it.

**Pull requests on a roadmap page:** a merged one stays merged, also when the Inbound page's GitHub
search is newer. The CI result stays beside the state after **Refresh**, and a pull request without
checks shows no "none".
