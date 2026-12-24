---
type: Fixed
summary: "Review no longer offers Apply for a knowledge update that can't be applied because the workspace has too many files."
---

## What changed

- A knowledge update can name a file that lies beyond what one search of the workspace looks through. Review now says so, says what helps, and offers Decline. Before, it offered Apply, which was then refused.
- To apply such an update, list its file under `sources` in `project-context.yaml`.
- When applying a set of files was interrupted and one of them lies beyond that limit, Review names the set and says how to reconcile it.
- A damaged knowledge update that is opened by itself says "This knowledge update can't be read."
