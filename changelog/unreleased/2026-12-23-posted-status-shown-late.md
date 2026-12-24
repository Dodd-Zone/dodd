---
type: Fixed
summary: "For people who work on Dodd: the council queue job no longer stops when GitHub shows a status it just posted a few seconds late."
---

## What changed
- `council-queue-reporter` took a status that was not visible yet for one from the wrong app, and posted nothing more until `last-run.json` was deleted. Now it looks again, and otherwise leaves that group to the next run. Only a status that is there and was created by another app stops it.
- `council-status.mjs` and a carried PASS look again in the same way.
