---
type: Added
summary: "The @dodd/ui package gains its first components: Button, Text link and Tooltip. Nothing in an install changes: no host uses the package yet."
---

## What changed
- `Button`: four variants, text, icon and text or an icon alone (a name is required), 32px and 44px on a phone, busy at a fixed width, disabled only with a visible reason.
- `Text link`: inline, external, "Open full page", ready-made filter and "more", as React and as plain HTML with the same markup. Unsafe addresses are not linked.
- `Tooltip`: on hover and keyboard focus, closed by Escape, always inside the window.
- `color.emerald-hover`, and `pnpm --filter @dodd/ui examples <file.html>`, which writes every example as one page. The end-to-end suite tests the same page (`20-ui-actions.spec.mjs`).
- The token and icon generators also refuse `<`, `>`, `!`, a raw `var(` and blank values, and an icon name with `arrow` or `maximize` anywhere in it.

## Upgrade steps
None.
