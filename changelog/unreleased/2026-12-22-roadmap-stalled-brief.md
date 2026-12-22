---
type: Added
summary: "The brief says which active roadmaps have stalled."
---

## What changed
- The brief's roadmap line names active roadmaps where nothing has moved for 14 days: "1 stalled (2026-q4)". A newer `updated:` in the roadmap, one of its streams or a task its steps link to counts as movement, so stamp it when you edit a file by hand. A roadmap that is on hold or finished isn't named.
- `roadmap_list` and `roadmap_get` give the date it last moved as `stalledSince`.
