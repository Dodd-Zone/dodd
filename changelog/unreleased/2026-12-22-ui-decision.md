---
type: Added
summary: "The @dodd/ui package gains the Properties line, a status button, the Decision bar and the Applied confirmation. Nothing in an install changes: no host uses the package yet."
---

## What changed
- `PropertiesLine` and `PropertyChip`: status, owner, priority, due and project of a record. A chip is text until the host allows a change; then it opens a list, asks first where the host wants it, and shows saving, failed and changed elsewhere. Alone it is the status button in a record header.
- `DecisionBar`: the choices for one record, each with its effect and what it still needs. It belongs to the revision that was read and starts again when that changes.
- `AppliedConfirmation`: what a decision has changed, announced before the next item opens, and "Queue clear" at the end.
- `Button` takes `blocked`, a reason that nobody can do anything about here. An Inline confirm that the host opens while somebody types takes the focus on its question, not on Cancel.

## Upgrade steps
None.
