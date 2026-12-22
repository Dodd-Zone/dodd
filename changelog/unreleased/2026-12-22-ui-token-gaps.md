---
type: Added
summary: "The @dodd/ui package gains hover, control-outline and tint colours and one keyboard focus style. Nothing in an install changes: no host uses the package yet."
---

## What changed
- `tokens.json`: `color.hover`, `color.outline` and `color.tint.{emerald,amber,coral,blue,violet}`.
- `@dodd/ui/focus.css`: class `dodd-focus`, a 2px emerald outline at 2px offset on `:focus-visible`, kept in forced colours.
- The self-test computes text contrast on every surface and fails under 4.5:1; `text-muted` on `raised` and on `selected` are the two listed exceptions.
- The generators are stricter: token values refuse `\`, `/*`, control characters, stray quotes and unbalanced parentheses; a new `arrow-` or `arrows-` icon needs the allow list. Font and image files in the package are never line-ending converted.

## Upgrade steps
None.
