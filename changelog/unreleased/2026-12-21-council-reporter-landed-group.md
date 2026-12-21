---
type: Fixed
summary: "The council queue reporter no longer posts a failure on a merge group that already landed, or over its own success."
---

## What changed
- `council-queue-reporter.mjs` re-checks right before posting whether the group commit is already in `stage` or no longer listed by the merge queue, and posts nothing then (outcomes `landed` and `dequeued` in the run record). A failed re-check is a retry.
- A `dodd/council` success the app's bot already posted on a group commit is never overwritten by a failure (`decided`), the mirror of the existing rule that a failure is never flipped to success.
- Seen on core #104: the group merged, and four seconds later a judgement of it that began while it was still queued (its PR had merged by then) put a red `dodd/council` on the landed stage commit.
