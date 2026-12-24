# System > Jobs: the open job

This takes the place of "The open job" in [dashboard.md](../dashboard.md), "System", until the parts of that file are put together.

- **Restart needed** marks a job whose definition was edited or added since Dodd was started. Its row, its panel, the counts and Run
  now go by the definition that runs until then.
- **The open job** (`?job=<name>`, frames `0047`, `0049`; `components/jobs/job-kind.tsx`) is a record of the page kit. From top to bottom:
  - its name, state, source and what runs it, by the same rules as the row;
  - **Needs attention**, only when something is wrong: failed (how often in a row, and why), late, a schedule or a definition that
    can't be used, tools that were refused to the agent, a restart that is needed. A job whose definition breaks while Dodd runs does
    not start by itself until the file is correct. If the name is defined twice and one definition can be used, it goes on starting by itself, until the restart by the definition that Dodd read when it started;
  - **What it does**: one sentence, and the full `description` in a fold;
  - **Runs by itself**: the switch (writes `jobs.<name>.enabled`; switching on records the fire that just passed as skipped, so the job
    first runs at its next fire), since when it is on, and **Run now**. A job of an agent asks before it is turned on or run, and
    names the tokens of its last run. A job that another scheduler runs, or whose definition can't be used, has neither and says why;
  - **Schedule** in words, with its time in UTC and yours. Edit writes `jobs.<name>.cron` and `timezone`; "Back to default" is there
    while they are set. Leaving with a schedule that is changed and not saved asks first;
  - **Note** (`jobs.<name>.note`): saved with Save. What is typed stays in this browser until then, for each job, also after a reload.
    It never replaces a note that was changed elsewhere meanwhile without saying so;
  - **Runs**: the last 20, newest first, and below them one run with its error and its log: the newest one, or the one in the address
    (`?job=<name>&run=<id>`, as Activity > Feed links to it), however old. A log of up to 8 MB is shown whole and can be copied; of a
    longer one the end, with the path of its file. Back leads from a run to the job, and from there to the list;
  - **Details** in a fold: the name for the command line, last success, 30 days (completed, failed and interrupted runs add up to the
    number of runs; refused, missed and skipped ones are named apart as not started; [jobs.md](../jobs.md), "Run outcomes") and the
    agent's settings;
  - links to its reports in the Library and its runs in Activity.
- **What can't be read** is named at the top of the job, with Retry, and what was read before stays, marked as from before, without a
  switch or Run now. The switch, the schedule and the note stand in `dodd.config.yaml`: while that file can't be used, they are not known,
  and the defaults that the scheduler goes by then are not shown in their place. A job of a pack, and one whose folder nobody may look
  into, is then "can't be read" and never "gone". The list says the same: without that file no job can be paused or run by hand, so
  "Pause all jobs" is not there.
- **What came of it is said**, also to a screen reader: how a run of Run now ended, and that a schedule was saved.
- **On a narrow list** (up to 750px) only the sources have a header. One of a purpose is there while its jobs are folded away, and stays
  after it was opened by hand, so that it can be folded again.
- **No answer to Run now** (the connection broke, or a proxy gave up waiting) is told as "the job may be running", not as "not run".

In the end-to-end suite (dashboard.md, "End-to-end suite"):

| # | Flow | Covers |
| --- | --- | --- |
| 7 | `system.jobs` | The open job: its runs with their logs, switch off and on, Run now |
| 33 | `jobs.*` | The Jobs list: groups, states, schedules in the workspace's zone, old addresses, the read every minute with typed text, the switches, the scheduler's states, what can't be read, and Retry on a phone ten times. The open job: ways in and out, typed text, the switch and Run now with their questions, its runs and their logs. Its own server and workspace |
