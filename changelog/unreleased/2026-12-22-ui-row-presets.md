---
type: Added
summary: "The @dodd/ui package gains the row for a roadmap, and its copy button keeps its size while it says Copied. Nothing in an install changes: no host uses the package yet."
---

## What changed
- `RoadmapRow`: its steps as a bar under the title, how many streams, at most one warning, the last activity and the status.
- `RowList` layouts can put the progress under the title. `RowFact` has the tone `warning`, amber with the warning triangle.
- `CopyButton`: "Copied" and "Copy failed" stand in a box under the button, so nothing beside it moves.
- `Status`: Active is an emerald dot of its own, so it no longer looks like Complete, which `statusOf` now knows.

## Upgrade steps
None.
