---
type: Fixed
summary: "Review names the steps left after a lesson is accepted; the model advisor no longer stops small requests; switching a job on leaves no Missed run"
---

## What changed

- The notice "Lessons are paused on this machine" says which new lessons wait because they aren't committed, and that two approvals are left: the current set, then the lesson. No commit is needed. With one such lesson, its page opens after the set is approved. Only the dashboard's own page can approve, as before.
- "Activation is paused on this machine" is shown only when there is a skill, check or app to approve.
- The model advisor asks nothing for a lookup, a small edit or a request to write one record (a lesson, a roadmap, a handoff, a task). A model that spends a scarce pool is still offered a cheaper one. In a terminal it gives the commands and names no Claude Desktop picker.
- A project folder or `project.yaml` that can't be read is named in Review instead of counting as "nothing to approve". A new lesson that isn't valid or is too long is no longer said to wait for a commit.
- A job that is switched on, by itself or with its pack, shows the fire that had already passed as "Skipped", no longer as "Missed".
