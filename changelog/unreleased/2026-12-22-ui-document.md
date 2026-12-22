---
type: Added
summary: "The @dodd/ui package gains Document and Code block. Nothing in an install changes: no host uses the package yet."
---

## What changed
- `Document`: a long text at reading width from HTML that the host has already cleaned, with its details in a fold and its source at the end. Code and tables scroll inside it. Also as plain HTML.
- Pictures from other websites in a document are not asked for until their button is pressed. They say that they load, that they failed, and can be tried again.
- `CodeBlock`: code with its name, line numbers and a button that copies all of it. Also as plain HTML.
- The second press of a double click on Discard, Undo, Dismiss or Retry no longer reaches the page under it, and a key that is held down presses once. `refuseSecondPress` and `usePressGuard` are exported for a host's own buttons.
- Toasts: an error that repeats stands there once. Save bar: a conflict without a way to compare offers Discard, and a consequence is announced and shown in full.
- Metric: the change of a number is emerald only when it is for the better, whatever the tone of the metric; for the worse it is grey.

## Upgrade steps
None.
