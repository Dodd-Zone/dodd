---
type: Changed
summary: "An approved pull request stays approved when only stage is merged into it"
---

## What changed
- **Council reporter:** the `council-queue-reporter` job carries a `dodd/council` PASS over to a new head when that head is a clean merge of `stage` into the approved commit: the merge commit's tree must be exactly what `git merge-tree` gives for the two, and it must land in `stage` as the approved commit would. Before, each such merge needed a review of nothing new.
- A rebase, a conflict solved by hand, any extra change, a heavier tier or a change to `ci.yml` still needs a new review. The reasons are in the job's log and under `carries` in its `last-run.json`.

## Upgrade steps
- **Automatic:** where the `council-queue-reporter` job is on, the job carries such approvals over by itself. It needs git 2.38 or newer.
