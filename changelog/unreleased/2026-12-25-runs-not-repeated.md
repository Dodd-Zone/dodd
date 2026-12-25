---
type: Fixed
summary: "A scheduled job that fails is tried once more, not at every start of Dodd."
---

## What changed
- A job that failed at its time was run again at each start of Dodd until its next time came. A failing Claude job cost money each
  time. Now it is tried once more at the next start, and then waits for its next time or for **Run now**.
- The end of a run is flushed to the disk at once. Before, a power cut could take the last run out of the history, and the job ran
  a second time.
- `jobs start` beside a running dashboard no longer runs the same time of a job twice.
