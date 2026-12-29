---
type: Added
summary: "Overview also says when a push of your content failed: no network, no sign-in, no right to write, or another reason."
---

## What changed

- When `commit-content.mjs --push` (the `content-commit` job with its push on, or a run by hand) fails, Overview shows the amber notice that it has for a stopped push, with the reason in plain words and what to do.
- A sign-in that is missing or refused, or a missing right to write, shows at once. No network, or another reason, shows only when pushes have failed for 3 hours or more with no good one between, so one short failure gives no notice.
- The notice goes after the next good push, also after a `git push` by hand from the workspace folder. A push that was stopped on purpose keeps its own notice.
- The output of the script, and so the log of the job, names the kind of failure too. What Git itself said is shown nowhere, because it can hold an address with a login.
