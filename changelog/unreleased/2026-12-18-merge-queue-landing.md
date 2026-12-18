---
type: Changed
summary: "Merge-queue machinery for PRs into stage (ci.yml merge_group, ci-summary, the train's council check); the ruleset stays unapplied and landing stays on the merge train until the council reporter is live."
---

## What changed
- `ci.yml` runs on `merge_group` (the full suite, Node 24 and 26, like a train) and has a new job `ci-summary` (the one required check: red when any job failed or was cancelled, or an expected `checks` matrix leg is missing or not success; a skipped job counts as passed; its script runs from the base checkout and reads the latest attempt of each job).
- `ops/scripts/council-gate.mjs` judges a merge-queue group against the council (first-parent chain; each PR open at the head the group merged, with a council success bound to that PR into `stage` whose base is covered). It is the library of the reporter and a read-only diagnostic CLI; no workflow runs it.
- `ci-select.mjs` runs no self-test group on the push that follows a queue merge when the passed `merge_group` run covers that exact commit; `release.mjs --prepare` reuses that run too.
- `train.mjs land` requires a trusted `dodd/council` success on every member's pinned head (created by the council app's bot, bound to the PR and `stage`, base covered). The `--no-council-check` option is removed.
- `docs/shipping.md`: "Landing: merge queue" (the flow, the trust boundary, bypass for `release.mjs`, rollback to the train). The merge-queue ruleset must not be applied until the council reporter job is running and the ruleset pins `dodd/council` to the council app; landing stays on `train.mjs` until then.
