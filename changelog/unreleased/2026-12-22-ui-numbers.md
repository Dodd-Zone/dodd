---
type: Added
summary: "The @dodd/ui package gains its number components: Metric, Sparkline, Value widget, Progress bar and Steps. Nothing in an install changes: no host uses the package yet."
---

## What changed
- `Metric`: a number, its change, a 14-day line and one link to what is counted. It says in words whether a change is better or worse. A missing number is "–" and "unavailable", a stale one says when it was read, and without a history it is a plain linked count.
- `Sparkline`: an inline SVG line with a text equivalent. It handles one point, all zeros, gaps and no data at one fixed size.
- `Value widget`, `Progress bar` (by state, with its number always beside it) and `Steps`.
- All five also as plain HTML with the same markup. Only Metric, and a Progress bar with an address, is a tab stop.
- The contrast self-test also covers what is drawn: every glyph, mark, line and bar reaches 3:1 on every ground and tint.

## Upgrade steps
None.
