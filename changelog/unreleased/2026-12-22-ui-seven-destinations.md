---
type: Changed
summary: "The menu has seven destinations: Projects is one of its own, and the number keys 1 to 7 follow the new order."
---

## What changed
- The menu shows Overview, Review, Projects, Work, Knowledge, Activity and System. Keys `1` to `7` open them in this order, so Work is `4` now (it was `2`) and Review is `2` (it was `3`).
- Projects moved out of Work. On a phone it is the first entry of More.
- `display.pages` picks the pages under Work and the pages that the search lists. Their order is fixed.
- "Page not found" links to the pages the menu shows.
- `/missions/<slug>`, `/library/item/<id>` and `/review/<kind>/<id>` open the record. Old addresses lead to the new pages; only `/library/proposals` answers "not found".

## Upgrade steps
None.
