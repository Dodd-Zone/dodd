---
type: Changed
summary: "Job schedules are planned with cron-parser 5 — the library that works out a job's last and next run moves from 4.9.0 to 5.10.7; saved schedules keep working and keep their run times."
---

## What changed

- Catch-up, the next run on the dashboard and the check of a new schedule use cron-parser 5. node-cron still starts the
  jobs, as before.
- Two ways to write a schedule that version 5 reads differently are translated for it, so nothing has to be edited: a
  value listed twice (`0,0`, `0,7`, `1,MON`, `*,5`), and a full range beside the other day field (`0 9 */1 * 1`,
  `0 9 1-31 * 1`). The saved schedule and what the dashboard shows stay as written.
- On the night the clock goes back, a time that comes twice is one planned run, the first. Version 4 counted the second one
  too when it looked back.
- A day-of-month list with 28 to 30 entries beside a day of the week (`0 9 1-30 * 1`) is planned the same way in every
  month. Version 4 ignored the list in months that were not longer than it.
- Known limit: on Lord Howe Island (`Australia/Lord_Howe`) and in Greenland (`America/Nuuk`, `America/Scoresbysund`) the
  last or next run can't be worked out for a short time around a clock change. The job still starts on time; only
  catch-up and the next run shown wait until that time is over.
