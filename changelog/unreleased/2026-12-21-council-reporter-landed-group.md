---
type: Fixed
summary: "The council queue reporter no longer posts a failure on a merge group commit that already landed."
---

## What changed
- `council-queue-reporter.mjs` re-checks right before posting whether the group commit is already in `stage` or no longer listed by the merge queue, and posts nothing then (outcomes `landed` and `dequeued` in the run record). A failed re-check is a retry.
- Unchanged on purpose: a failure the app posted on a group is never flipped to success, and a success it posted on a queued group is still replaced by a failure when the council revokes a PR's PASS afterwards (failure wins).
- Seen on core #104: the group merged, and four seconds later a judgement of it that began while it was still queued (its PR had merged by then) put a red `dodd/council` on the landed stage commit.
