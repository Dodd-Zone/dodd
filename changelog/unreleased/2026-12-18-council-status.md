---
type: Added
summary: "The council verdict is recorded as a dodd/council commit status on the reviewed head, bound to its PR, branch and base (ops/scripts/council-status.mjs)."
---

## What changed
`ops/scripts/council-status.mjs --repo <owner/name> --pr <n> --sha <head> --state PASS|FIX|HOLD [--tier T1] [--scores "9/9/8"] [--round 2]`
posts the `dodd/council` commit status (success, failure or pending) on the PR's current head. The description ends with the binding
`pr=<n> base=stage@<base commit>`. The script refuses a stale `--sha`, a closed PR, or a PASS for a PR that does not target `stage`
(stacked PRs get their PASS after retargeting). The gates trust a council success only when it carries the binding for that PR and
`stage`, its base commit is part of the history the PR merges onto, and its creator's numeric user id is listed in the repository
variable `COUNCIL_STATUS_POSTERS`. `docs/shipping.md` has the section "Council verdict as a commit status". Nothing reads the status
yet; the merge queue PR builds on it. The PR body record stays as it is.
