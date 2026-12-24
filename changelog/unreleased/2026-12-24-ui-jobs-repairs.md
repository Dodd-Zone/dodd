---
type: Fixed
summary: "Jobs: the list and the open job say the same, and what they say is right."
---

## What changed
- A job whose definition breaks while Dodd runs does not start by itself until its file is correct. The open job says so, and no next run is shown; before, it said that the version from before stays in use. If its name is defined twice, the usable definition goes on, and the open job says that.
- While `dodd.config.yaml` can't be used, the list no longer offers "Pause all jobs" or says that Run now still works, and it says why.
- "Needs you" lists a job that failed three times or more in a row by the same rule as the number of failing jobs, and so does the brief: once a run was skipped after them, it is no longer listed.
- The jobs of a pack no longer stand under Core for a moment after `dodd.config.yaml` was read while another program was writing it.
- For a screen reader, and for everybody to read: how a run of Run now ended, and that a schedule was saved.
- On a narrow list, a group that was folded away can be opened and folded again; its header no longer goes with the press.
- In a window of about 1024 pixels, the runs of a job without a next run stand under those of the others.
