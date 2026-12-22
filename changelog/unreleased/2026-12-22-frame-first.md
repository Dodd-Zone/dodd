---
type: Changed
summary: "A dashboard page shows its frame at once — the counters in the menu follow a moment later."
---

## What changed

The root layout no longer waits for the Review, Inbound, release and report counts before it sends a
page. The menu, the title and the page go first; the counts appear when they are ready. Until then no
badge is drawn and the foot of the phone's More page names no count. On a refresh the old numbers stay
until the new ones arrive.
