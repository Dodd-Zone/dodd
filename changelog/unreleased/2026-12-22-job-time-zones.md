---
type: Added
summary: "A job's schedule can be set in your own time zone."
---

## What changed
- New `jobs.<name>.timezone` in `dodd.config.yaml`: the zone the job's schedule is read in, by name (`Europe/London`). It works with a `cron` of your own or alone, to run the job's built-in schedule at that hour in your zone. The zone handles clock changes: 09:00 stays 09:00. A job inside the hour that comes twice when the clocks go back can run twice that night.
- The "Change" schedule editor on System > Jobs now writes the zone beside the schedule, so the file says which time is meant. The schedule route takes an optional `timezone`.
- Schedules you already have keep their times: a `cron` without a zone is still read in the job's own zone, which is UTC for the jobs Dodd ships.
- Changing a schedule on the dashboard never starts a run. Editing `cron` or `timezone` in the file by hand can still run the job for an hour that has already passed that day.
- A zone name that doesn't exist is refused, or shown on the job's row when it was typed into the file.

## Upgrade steps
- **Optional:** to run a job at a local hour, set `jobs.<name>.cron` and `jobs.<name>.timezone` together. Going back to an older release ignores the zone, so set such schedules again there. The older release leaves `timezone` in the file: check it, or remove it, before you come forward again.
