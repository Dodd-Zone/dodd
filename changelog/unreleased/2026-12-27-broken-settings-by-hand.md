---
type: Fixed
summary: "While `dodd.config.yaml` can't be used, no agent job runs by hand either, and the answer names the file and what is wrong in it."
---

## What changed
- The route `/api/jobs/<job>/trigger` answers 409, and the command `trigger` (also with `--dry`) ends with exit code 2. Before, the job ran with built-in settings, which could cost tokens.
- Node jobs of the core still run through the route, the command and **Check for releases**. As before, Run now on System > Jobs is off for every job then, and the tool `job_start` starts nothing; its answer now says what is wrong in the file.
- The scheduler's log and the history give the file as the reason why a pack's job didn't run, not "its pack is off or held". The log no longer calls an agent job "disabled" then.
