---
type: Added
summary: "Shared UI package: hover, outline and tint colours and one focus style — nothing in an install changes: no host uses @dodd/ui yet."
---

## What changed
- `tokens.json`: `color.hover`, `color.outline` and `color.tint.{emerald,amber,coral,blue,violet}`.
- `@dodd/ui/focus.css`: class `dodd-focus`, a 2px emerald outline at 2px offset on `:focus-visible`, kept in forced colours.
- `color.text-muted` is lighter (`#869391`, was `#7D8A88`), so every text colour reads at 4.5:1 or better on every surface and tint; the self-test fails under that.
- The generators are stricter: token values refuse `\`, `/*`, control characters, stray quotes and unbalanced parentheses or brackets; `maximize` is refused and a new `arrow-` or `arrows-` icon needs the allow list. Font and image files in the package are never line-ending converted.

## Upgrade steps
None.
