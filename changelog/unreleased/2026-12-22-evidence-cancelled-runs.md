---
type: Fixed
summary: "PR evidence check ignores replaced runs — a cancelled check no longer fails the pull request once a newer run of the same check on the same commit succeeded."
---

## What changed
- `evidence.mjs check` failed on any cancelled run on the head, for example the one GitHub cancels when a pull request's text is edited twice. It now accepts a cancelled run only when a newer run with the same name, from the same app and on the same commit, succeeded. A cancelled run without one, or one newer than the success, still fails, and so does one whose only later success is a re-run of an older run.
- Self-tests no longer inherit the `DODD_*` switches of the session that starts them, so `DODD_LESSONS_TOOL=0` and similar settings cannot make them fail.
- The pack tools self-test no longer fails when the system picks a port Dodd uses by default.
