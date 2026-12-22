---
type: Added
summary: "The @dodd/ui package gains the register toolbar, Show more, Empty state and Loading skeleton, and its rows keep more presses to their controls. Nothing in an install changes: no host uses the package yet."
---

## What changed
- `RegisterToolbar`: search, at most three filters, sort, Clear, "24 of 61", and choosing several records. In a narrow place the filters fold behind one button with their number.
- `ShowMore`, `EmptyState` and `Skeleton`, also as plain HTML. The skeleton takes the columns of the list it stands for.
- `Row`: a select or any other form control in a row is pressed itself, not the row; a button that turns into words does not let the second press of a double click through; a long reason for a broken record wraps instead of narrowing every title; a part that comes or goes does not close an open menu beside it.
- `Disclosure`: opened before the page's script was ready, it follows the next press.
- `MissionRow`: a count below zero is "–".

## Upgrade steps
None.
