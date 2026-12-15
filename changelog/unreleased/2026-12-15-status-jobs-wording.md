---
type: Fixed
summary: "Status names each pack beside its switch and says when releases were never checked; Jobs says when the scheduler is off and offers Try again when it cannot load."
---

## What changed
- System > Status: a pack row is named by its pack id with its checkout folder as detail, so two checkouts on the same branch name are told apart; "Newest release" reads "Not checked yet" until a release check has fetched that repo (no longer the installed version); Packs, a pack's About and Status use one phrase, "not at a release tag".
- System > Jobs: with the scheduler off, "Scheduler off · N enabled jobs will not run" sits above the list (not behind "Show"), "Next run" reads "not scheduled", the job switch is labelled "Enabled", and a failed load shows a plain message with "Try again" and the technical detail collapsed.
