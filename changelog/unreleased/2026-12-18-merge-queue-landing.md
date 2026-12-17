---
type: Changed
summary: "PRs into stage land through GitHub's merge queue with auto-merge once CI and the council have passed their exact head; merge trains stay as the fallback."
---

## What changed
- `ci.yml` runs on `merge_group` (the full suite, Node 24 and 26, like a train) and has two new jobs: `council-gate` (merge queue only; `ops/scripts/council-gate.mjs` walks the group's first-parent chain and posts the `dodd/council` status on the merge-group commit only when every merged PR still has the head it was merged at and that head carries a council success from a login in the repository variable `COUNCIL_STATUS_POSTERS`) and `ci-summary` (the one required check: red when any job failed or was cancelled, or an expected `checks` matrix leg is missing or not success; a skipped job counts as passed).
- `ci-select.mjs` runs no self-test group on the push that follows a queue merge when the passed `merge_group` run covers that exact commit; `release.mjs --prepare` reuses that run too.
- `train.mjs land` also requires a trusted `dodd/council` success on every member's pinned head (`--no-council-check` skips it).
- `docs/shipping.md`: "Landing: merge queue" (the flow, bypass for `release.mjs`, rollback to the train).

The queue is switched on by one admin ruleset change on the repository (merge queue, required checks `ci-summary` and `dodd/council`, "Allow auto-merge") and the repository variable `COUNCIL_STATUS_POSTERS`; open PRs need a new head and a fresh PASS after that; until then nothing changes.
