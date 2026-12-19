---
type: Changed
summary: "The merge-queue reporter attests the heavy CI jobs when every group was required, and a PASS lints the head's ci.yml with the base's lint"
---

## What changed

- **Reporter attestation.** When the base classifier (`review-tier --pr`: the installed code over the path map committed at the PR's
  base commit) selects every CI group for a PR (a self-protected path such as `ci.yml`, an unmapped path, a symlink or a mode change),
  `council-gate.mjs` (and so `council-queue-reporter.mjs`) requires every heavy job of the head's `ci.yml` run to have concluded `success` in
  the Actions API before a group gets its PASS. The heavy jobs are those of the base's `ci.yml`. A skipped, cancelled, failed or missing job,
  an unfinished run or no run fails the group; a failing lookup is a retry. `review-tier` prints the selected groups as `ci: { groups, all }`.
- **Which run.** The run must be the `ci.yml` run of that pull request on the head: it lists the pull request (number, current base branch,
  this head) and comes from this repository. Another pull request's, another base's or a fork's run on the same commit does not count, and
  a retargeted or stacked pull request needs a fresh CI run. The jobs must belong to the run's latest attempt, one job per name. A base
  map the code cannot use fails the group instead of being retried.
- **Base lint on the head.** A PASS from `council-status.mjs` for a PR that changes `.github/workflows/ci.yml` also requires the head's file
  to pass the base's workflow lint (this checkout's `lib/workflow-lint.mjs`, the base commit's map, the head's file read through the API).
- The workflow lint refuses two jobs with the same display name. `council-status` refuses a PASS when the base moved while the tier was
  computed, when the checkout it runs from contains the PR's head, or when the `yaml` package is missing (it says to install dependencies).
- `lib/ci-attest.mjs` is a self-protected path.
