---
type: Changed
summary: "Merge-queue machinery for PRs into stage (ci.yml merge_group, ci-summary, an interim council gate); the ruleset stays unapplied and landing stays on the merge train until an out-of-band council reporter exists."
---

## What changed
- `ci.yml` runs on `merge_group` (the full suite, Node 24 and 26, like a train) and has two new jobs: `council-gate` (merge queue only, interim: `ops/scripts/council-gate.mjs` walks the group's first-parent chain and posts the `dodd/council` status on the merge-group commit only when every merged PR still has the head it was merged at and that head carries a council success bound to that PR into `stage`, from a user id in the repository variable `COUNCIL_STATUS_POSTERS`) and `ci-summary` (the one required check: red when any job failed or was cancelled, or an expected `checks` matrix leg is missing or not success; a skipped job counts as passed; its script runs from the base checkout and reads the latest attempt of each job).
- `ci-select.mjs` runs no self-test group on the push that follows a queue merge when the passed `merge_group` run covers that exact commit; `release.mjs --prepare` reuses that run too.
- `train.mjs land` requires a trusted `dodd/council` success on every member's pinned head (poster id from the repository variable only, bound to the PR and `stage`, base covered). The `--no-council-check` option is removed.
- `docs/shipping.md`: "Landing: merge queue" (the flow, the real limit of the interim gate, bypass for `release.mjs`, rollback to the train). The merge-queue ruleset must not be applied yet: the council gate runs from the group's own `ci.yml`, so a PR editing it can approve itself. Landing stays on `train.mjs` until the out-of-band reporter is live and the ruleset pins `dodd/council` to its app.
