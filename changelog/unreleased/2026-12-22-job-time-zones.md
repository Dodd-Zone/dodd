---
type: Added
summary: "A job's schedule can be set in your own time zone."
---

## What changed
- New `jobs.<name>.timezone` in `dodd.config.yaml`: the zone the job's schedule is read in, by name (`Europe/London`). It works with a `cron` of your own or alone, to run the job's built-in schedule at that hour in your zone. The zone handles clock changes.
- The "Change" schedule editor on System > Jobs now writes the zone beside the schedule, so the file says which time is meant. The schedule route takes an optional `timezone`.
- Schedules you already have keep their times: a `cron` without a zone is still read in the job's own zone, which is UTC for the jobs Dodd ships.
- A schedule or zone edited in the file no longer runs the job for a time that had already passed. That fire is recorded as skipped, as after an edit on the dashboard. A fire that was really missed is still caught up.
- A nightly job no longer runs twice on the night the clocks go back.
- While `dodd.config.yaml` is broken, a running scheduler keeps its schedules instead of moving to the built-in ones. A fire missed meanwhile is caught up after the repair.
- A zone name that doesn't exist is refused, or shown on the job's row when it was typed into the file.

## Upgrade steps
- **Optional:** to run a job at a local hour, set `jobs.<name>.cron` and `jobs.<name>.timezone` together. Going back to an older release ignores the zone, so set such schedules again there. The older release leaves `timezone` in the file: check it, or remove it, before you come forward again.
