---
type: Changed
summary: "The open job on System > Jobs is rebuilt — what is wrong comes first, runs show their whole log, and an agent job names its cost before it runs."
---

## What changed

- A job opens with what is wrong and what to do about it, then what it does, its switch, schedule, note, runs and details.
- A run opens with a press, has an address of its own, and shows its whole log with "Copy whole log". Of a log over 8 MB the end is
  shown, with the path of its file. Back leads from the run to the job.
- Turning on an agent job, or running it now, asks first and names the tokens of its last run.
- "Restart needed" marks a job whose definition was edited or added since Dodd was started. Its row, its panel, the counts and Run
  now all go by the definition that runs.
- A schedule shows its time in UTC and yours. Leaving with a changed schedule that is not saved asks first.
- A note is saved with Save, no longer when you leave the field. What you typed stays in this browser until then, and never
  replaces a note that was changed elsewhere without saying so.
- A run of a job whose definition is broken still opens.
- On a phone an open job is read again every minute, as on a wide screen. Before, it stood still until it was closed.
- While `dodd.config.yaml` can't be used, an open job says that its switch, schedule and note are not known, and shows no defaults
  in their place. When no answer comes to Run now, it says that the job may be running.
