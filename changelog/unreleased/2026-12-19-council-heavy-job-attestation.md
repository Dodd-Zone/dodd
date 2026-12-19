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
- **Base lint on the head.** A PASS from `council-status.mjs` for a PR that changes `.github/workflows/ci.yml` also requires the head's file
  to pass the base's workflow lint (this checkout's `lib/workflow-lint.mjs`, the base commit's map, the head's file read through the API).
- `lib/ci-attest.mjs` is a self-protected path.
