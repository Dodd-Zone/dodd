---
type: Fixed
summary: "Scheduled jobs keep their times over a clock change and New Year, and a killed Dodd's job is ended at the next start."
---

## What changed
- On the day after clocks go forward, a job with a time zone lost its times: one that runs every 5 minutes ran 97 times instead
  of 288. The scheduler now looks for a missed time every minute instead of every 15, also after the computer slept.
  A time that passes while the job itself still runs is left out, as its next one comes anyway.
- While a job waits for another one to end, `scheduler.log` says it once and not at each try.
- `runIsoWeeks`: 2026 has 53 weeks, so an `odd` Friday job would have run on January 1 and 8, and an `even` one not for three weeks.
  The weeks are counted on over New Year now. From 2027 to 2032, `even` and `odd` are therefore the other way round from the
  calendar's week number. If you update only after January 3, 2027, such a job moves by one week, once.
- macOS and Linux: the job of a Dodd that was killed worked on without a time limit, beside the next job. The next start, or the
  next job, ends it. A process that only got the same number is left alone.
- Very rarely two processes that started a job at the same moment both ran it. Now only one does.
