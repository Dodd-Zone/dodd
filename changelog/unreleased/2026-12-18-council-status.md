---
type: Added
summary: "The council verdict is recorded as a dodd/council commit status on the reviewed head (ops/scripts/council-status.mjs)."
---

## What changed
`ops/scripts/council-status.mjs --repo <owner/name> --pr <n> --sha <head> --state PASS|FIX|HOLD [--tier T1] [--scores "9/9/8"] [--round 2]`
posts the `dodd/council` commit status (success, failure or pending, the base commit at the end of the description) on the PR's current
head and refuses a stale `--sha`, a closed PR, or a PASS for a PR that does not target `stage` (stacked PRs get their PASS after retargeting). The gates trust only a council success posted by a login in the repository variable `COUNCIL_STATUS_POSTERS`. `docs/shipping.md` has the section
"Council verdict as a commit status". Nothing reads the status yet; the merge queue PR
builds on it. The PR body record stays as it is.
