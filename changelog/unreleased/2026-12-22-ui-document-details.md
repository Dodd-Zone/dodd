---
type: Changed
summary: "The Document of @dodd/ui is easier to use with a screen reader and in right-to-left text. Nothing in an install changes: no host uses the package yet."
---

## What changed
- `Document` takes `headingLevel`, so that its headings stand below the title of the page. Code and tables that scroll have a name.
- That a picture loads is announced in every browser, and the edge of its button can be told from the ground.
- The bullets of a right-to-left list stand at the right, and a checkbox in a list with space around its entries has no bullet beside it.

## Upgrade steps
None.
