---
type: Added
summary: "The @dodd/ui package gains rows for a roadmap and for a roadmap step, and its copy button keeps its size while it says Copied. Nothing in an install changes: no host uses the package yet."
---

## What changed
- `RoadmapRow`: its steps as a bar under the title, how many streams, at most one warning, the last activity and the status.
- `RoadmapStepRow`: the key of its task, its pull request, at most one warning, a link to its question in Review and the status.
- `RowList` layouts can put the progress under the title. `RowFact` can open an address outside Dodd in a new tab.
- `CopyButton`: "Copied" and "Copy failed" stand in a box under the button, so nothing beside it moves.
- `statusOf` knows Complete.

## Upgrade steps
None.
