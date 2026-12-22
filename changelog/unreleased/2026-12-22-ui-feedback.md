---
type: Added
summary: "The @dodd/ui package gains toasts, Inline alert, Freshness line, Form section and Save bar. Nothing in an install changes: no host uses the package yet."
---

## What changed
- `Toasts` with `useToasts`: brief messages in the corner, announced once, with at most one action. A success goes away by itself, but not while it is hovered or focused; an error stays until it is closed.
- `InlineAlert`: what is wrong and what to do, with a retry and the sources that could not be read. After a partial read it says what is missing. Also as plain HTML.
- `Freshness`: how long ago the last refresh that worked was, and whether that is too old. Also as plain HTML.
- `FormSection` and `FormRow`: fields that belong together, side by side where there is room.
- `SaveBar`: one bar for a form, with what will change and what became of saving it. What was typed stays after an error or a conflict.

## Upgrade steps
None.
