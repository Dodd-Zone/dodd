---
type: Fixed
summary: "A second click on a task on the board always opens it — and a roadmap no longer shows a merged pull request as open."
---

## What changed
**Tasks board and week:** when the page loaded slowly, typing in the search right after clicking a task
dropped the click, and clicking the same task again did nothing. The second click now opens it.

**Pull requests on a roadmap page:** a merged one stays merged, also when the Inbound page's GitHub
search is newer. The CI result stays beside the state after **Refresh**, and a pull request without
checks shows no "none".
