---
type: Fixed
summary: "UI library: the copy button's words are no longer covered or cut off in the plain form, and a Path keeps its size while it says them."
---

## What changed
- Plain form: the box with "Copied" or "Copy failed" of one row stands above the next row and the next list. `copyButtonHtml({ align: 'end' })` (`data-align="end"`) ends it at the button's right edge; a row's actions and a code block's header do so by themselves.
- The copy button has no tooltip while the words stand, so no hidden tooltip takes an Escape from the panel around it.
- A Path shows the words over the end of its line and keeps its width.
