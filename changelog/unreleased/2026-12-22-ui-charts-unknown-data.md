---
type: Fixed
summary: "Shared UI package: charts say when data is missing or old — Health strip, Flow chart and Run dots. Nothing in an install changes: no host uses @dodd/ui yet."
---

## What changed
- `Health strip`: an unavailable source says "status unavailable" before its last known text, a source that sent nothing keeps its line, and a state from a newer version is unavailable instead of an error. A line with a link but no detail is the link itself.
- `Flow chart`: days left out between two others, or given twice, are marked as days without a number, and rows without a readable date are counted in the heading. Its two links are underlined also where the host removes underlines.
- `Run dots`: the sentence for screen readers says "oldest first", and the label is said also when there are no runs.
- `Metric`: a change that rounds to nothing is "no change", not "up 0 points, better".

## Upgrade steps
None.
