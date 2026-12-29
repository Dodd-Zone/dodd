---
type: Added
summary: "At most 5 new ideas from sessions are offered in Review in any 7 days, as for lesson candidates; the others are held back and come later."
---

## What changed

- Until now every idea that a session wrote stood in Review the next morning. Now the ideas over the limit wait until a place is free. None is dropped, and none expires.
- The output of the job `proposals-intake` names each idea that it holds back, and until when at the earliest. An agent that saves its log is told how many of its ideas are over the limit; ideas in other logs that the job hasn't collected yet don't count there.
- Review doesn't show the ideas that are held back. `proposals.mjs list --held` lists them, and `proposals.mjs admit <cid>` offers one now.
- Ideas that already wait in Review stay there and don't count.

## Upgrade steps

- **Optional:** set `modules.dodd-improve.config.maxNewProposalsPerWeek` in `dodd.config.yaml` for another number of new ideas per 7 days.
