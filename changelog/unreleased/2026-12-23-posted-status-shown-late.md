---
type: Fixed
summary: "The council queue job no longer stops when GitHub shows a status it just posted a few seconds late — it looks again, and otherwise leaves that group to the next run."
---

## What changed
- `council-queue-reporter` took a status that was not visible yet for one from the wrong app, and posted nothing more until `last-run.json` was deleted. Now only a status that is there and was created by another app stops it.
- `council-status.mjs`, a carried PASS and the approval of a small change look again in the same way.
