---
type: Fixed
summary: "A release checks the install from any checkout — `release.mjs --prepare` runs its four checks (doctor, upgrade plan, staging smoke check, packs) also outside `<org>/dev`, and `--finish` refuses while one did not run and nobody named it."
---

## What changed

- For maintainers. In a checkout outside `<org>/dev`, `--prepare` skipped all four checks, and the release pull request said so only in its table. It now
  finds the installed core and the staging copy from the workspace (`--ws`, else `DODD_HOME`). `--installed-core` and `--staging` name other folders.
- A check that did not run stands at the top of the output and of the pull request, with the reason. `--finish` refuses until `--accept-skipped <check>` names it.
- `--prepare --dry-run` runs the four checks too. `--no-smoke` leaves the smoke check out; it then counts as not run.
- `staging.mjs start --copy <folder>` serves a staging copy from any clone except the installed core; `stop` and `status` take `--copy` too.
- A doctor that stops before its summary, a pack check that breaks off and a staging dashboard that is not started count as not run.
- The dry run scans what the release pull request would say about this install, before anything is pushed.
- A local path before a full stop is replaced in public texts too.

## Upgrade steps

- **After:** for maintainers with a release pull request that an older `release.mjs` opened: run `--prepare` again before the merge. After the merge, finish it with `--accept-skipped doctor,upgrade-plan,smoke,packs`.
