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
- On the night the clock goes back, a fixed time that comes twice is one planned run, the first. Version 4 counted the
  second one too when it looked back. A job that runs every hour still runs in both hours.
- A day-of-month field that names almost every day, or names many days twice, beside a day of the week (`0 9 1-30 * 1`)
  is planned on the days it names and on that weekday, in every month. Version 4 ignored such a list in some or all
  months.
- A weekday list with repeats that adds up to eight entries (`1-5,1,3,5`) is planned on the days it names. Version 4 took
  it for every day.
- A malformed field that version 4 let pass, such as `5*` or `0-`, is refused now, with a reason.
- Known limit: on Lord Howe Island (`Australia/Lord_Howe`), on the Chatham Islands (`Pacific/Chatham`) and in Greenland
  (`America/Nuuk`, `America/Scoresbysund`) the last or next run can't be worked out for some hours around a clock change.
  The job still starts on time; catch-up, the next run shown and saving a new schedule wait until that time is over.
