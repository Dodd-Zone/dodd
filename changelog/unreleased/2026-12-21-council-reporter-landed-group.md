---
type: Fixed
summary: "The council reporter skips failures for landed merge groups — It no longer posts a failure on a merge group commit that it finds is already in stage."
---

## What changed
- `council-queue-reporter.mjs` re-checks right before posting a failure whether the group commit is already in `stage` (`compare stage...<commit>` is `behind` or `identical`) and posts nothing then (outcome `landed` in the run record). Only that answer skips the post: a lookup that fails, or a group the queue merely no longer lists, still posts the failure (failure wins while the group waits).
- Unchanged on purpose: a failure the app posted on a group is never flipped to success, and a success it posted on a queued group is still replaced by a failure when the council revokes a PR's PASS afterwards (failure wins).
- Seen on core #104: the group merged, and four seconds later a judgement of it that began while it was still queued (its PR had merged by then) put a red `dodd/council` on the landed stage commit.
