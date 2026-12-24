---
type: Fixed
summary: "Jobs: no pause is asked for again by itself, and a job that is off is never said to start."
---

## What changed
- **Pause all jobs:** when `dodd.config.yaml` broke while the question was open, or all jobs were paused elsewhere, the question came back by itself later. It is closed now.
- **A definition that can't be used:** the open job says when the job is off, instead of what its starts do. Where a name is defined twice, it says "its scheduled starts go on" only while something starts it.
- **Schedules of other tools:** "Every hour at :05" names its zone where that is half an hour or a quarter off the workspace's.
