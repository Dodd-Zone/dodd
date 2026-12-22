---
type: Fixed
summary: "A time zone Dodd doesn't know takes only that job off the schedule."
---

## What changed
- `UTC+4` or `local` as a job's `timezone` in `dodd.config.yaml` gave a failed run, and with a job that runs every second week the scheduler didn't start. Such a job is now left out, its row on System > Jobs says why, and every other job runs. Write the place instead, such as `Asia/Dubai`.
