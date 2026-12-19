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
- **Which run.** GitHub lists a run's pull requests as they are now, so the attestation does not trust that list alone. The run must be a
  `pull_request` run of `ci.yml` of the pull request's own head branch and repository (a pull request from a fork is not attested), list
  that pull request and no other, and be created after the pull request's base branch last changed (its timeline's latest
  `base_ref_changed` or `automatic_base_change_succeeded`, strictly; an unreadable timeline fails closed). Another pull request's, another branch's, another event's or a fork's run on
  the same commit does not count, and a retargeted or stacked pull request needs a push of a new commit (or a close and reopen) after the retarget, since a re-run keeps the old creation time. The jobs must belong to the run's latest attempt, one job per name. A base
  map the code cannot use fails the group instead of being retried.
- **Base lint on the head.** A PASS from `council-status.mjs` for a PR that changes `.github/workflows/ci.yml` also requires the head's file
  to pass the base's workflow lint (this checkout's `lib/workflow-lint.mjs`, the base commit's map, the head's file read through the API).
- The workflow lint refuses two jobs with the same display name, matrix legs included (a job named `checks (26)` next to the `checks` matrix). `council-status` refuses a PASS when the base moved while the tier was
  computed, when the checkout it runs from contains the PR's head, or when the `yaml` package is missing (it says to install dependencies).
- `lib/ci-attest.mjs` is a self-protected path.
