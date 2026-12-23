---
type: Fixed
summary: "Opening a page — a script that arrives at the wrong moment no longer makes the browser report an error and draw the page a second time."
---

## What changed
Every page depends on a small script of its own for the error screen. When that
file arrived just as the browser took the page over, React reported error #418
and drew the whole page again. It was rare (about once in 120 openings), could
happen on any page, and the page was right afterwards. A test now lets the file
arrive at exactly that moment.
