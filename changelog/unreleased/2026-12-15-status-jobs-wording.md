---
type: Fixed
summary: "Status names each pack beside its switch and says when releases were never checked; Jobs says when the scheduler is off and offers Try again when it cannot load."
---

## What changed
- System > Status: a pack row is named by its pack id with its checkout folder as detail, so two checkouts on the same branch name are told apart. "Newest release" shows what the last release check found for that repo: "Not checked yet" before one, "Check failed" when its fetch failed, and never the installed version. Status, Packs and a pack's About say "not at a release tag" in one wording.
- System > Jobs: with the scheduler off, "Scheduler off · N enabled jobs will not run" sits above the list (not behind "Show"), "Next run" reads "not scheduled" (or "paused"), no job is called Late while nothing can start it, and the job switch is labelled "Enabled". A failed load shows plain words with "Try again" and the technical detail collapsed.
