---
type: Changed
summary: "An open job says first what is wrong, shows the whole log of each run, and an agent job names its cost before it runs."
---

## What changed

- A job opens with what is wrong and what to do about it, then what it does, its switch, schedule, note, runs and details.
- A run opens with a press, has an address of its own, and shows its whole log with "Copy whole log". Of a log over 8 MB the end is
  shown, with the path of its file. Back leads from the run to the job.
- A link to a run, for example from Activity > Feed, opens that run however old it is. A run that is gone is named as such.
- Turning on an agent job, or running it now, asks first and names the tokens of its last run. How a run of Run now ended is said.
- "Restart needed" marks a job whose definition was edited or added since Dodd was started. Its row, its panel, the counts and Run
  now all go by the definition that runs.
- A job whose definition breaks while Dodd runs does not start by itself until its file is correct, and the job says so. Its earlier runs still open. Where its name is defined twice and one definition can be used, it goes on starting, and the job says that.
- A schedule shows its time in UTC and yours. Leaving with a changed schedule that is not saved asks first.
- A note is saved with Save, no longer when you leave the field. What you typed stays in this browser until then, and never
  replaces a note that was changed elsewhere without saying so.
- On a phone an open job is read again every minute, as on a wide screen. Before, it stood still until it was closed.
- While `dodd.config.yaml` can't be used, an open job says that its switch, schedule and note are not known, and shows no defaults
  in their place.
- For people who build on Dodd: `GET /api/jobs/<name>?run=<id>` answers for a run of any age, returns it as `run`, and answers 404 when the job has no such run.
