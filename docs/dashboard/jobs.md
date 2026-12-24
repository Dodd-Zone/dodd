# Jobs `/system`

System > Jobs lists every scheduled job on the page kit (frames `0047`, `0048`; `components/jobs/JobsList.tsx`): is it
healthy, and when does it run next. One row per job with its name, what runs it, what it does, its state, its schedule, the
next run and its last ten runs.

- **Groups.** By where a job comes from (Core first, then each pack by name) and, inside that, by its purpose
  (`display.category`, [jobs.md](../jobs.md); "Other" without one). Inside a purpose the order is by name, so a refresh moves
  nothing. Groups fold, and the browser remembers which.
- **State** is one rule (`lib/job-health.ts`), the same for the row, for `status=` and for a count of failing jobs:
  Can't be read, State unknown, Runs elsewhere, Running, Off, Failed, Not scheduled, Late, Check result, On, the first that
  holds. *Check result* is a run that ended well, but a tool was refused to its agent, or the agent's report could not be read
  (`degraded` in the run history). *Failing* is a job that this scheduler runs, that is on and whose latest run failed. No job is Late while the
  scheduler is off or the jobs are paused, since nothing was due to start it.
- **What runs it.** "Agent · claude" spends tokens and says so; "Script · node" does not.
- **Schedule** in words, at the time it is in the zone of the workspace (this computer): a job kept as 08:05 UTC reads "Daily at 12:05"
  in Yerevan. Where that can't be said in the same words, it is the job's own time with its zone. A job that is off reads
  "Would run daily at 07:00" and has no next run.
- **Address:** `q` (every word, in the name, id, what it does, purpose, group, source or your note), `status` (failing, on,
  off), `source`, `runner` (agent, script) and `job`, the open one. Older addresses lead to the new ones: `/pulse`,
  `?tab=jobs`, `?jq=`, `?jstate=` and `?jrunner=`; `?jcat=` and `?jgroup=` have no successor and are dropped.
  `?tab=activity` is Activity > Feed.
- **Read again** every minute while the page is visible; "Updated 1 min ago" beside the title says how old it is. What is
  open, typed or focused stays. The page first asks `GET /api/health?scope=web`: without an answer, or with one from another
  build, nothing is loaded and the line grows old. The next click loads the new build.
- **Pause all jobs** asks first; **Resume all jobs** does not. What falls due while paused is skipped, and the answer names
  the jobs with a missed run that will not be made up, also one missed before the pause. Run now still works, and a job that
  runs elsewhere goes on.
- **Alerts** say what is wrong and what it does to the jobs: `dodd.config.yaml` can't be used, the scheduler is off (with
  the number of jobs that will not start and the reason; the scheduler's own words are under Details), all jobs are paused,
  or a job that is on has a schedule that can't be used, such as an unknown time zone. A dashboard on standby says that
  another Dodd process starts the jobs.
- **What can't be read** is named above the rows with the reason, and the rest stays: one definition, the packs, or the
  history of runs (then states and runs are "unknown" and "unavailable", never 0; the groups and what a job does stay, from
  its definition). If the jobs can't be read at all, the
  page says so and **Retry** reads them again.
- **The open job** (`?job=<name>`; beside the rows above 1240px, a sheet below that, a full page with Back on a phone; a name
  with no job shows "Job not found"):
  - the run that a link names (`?job=<name>&run=<id>`, as in Activity > Feed), however old: when, outcome, error and the
    end of its log. It goes from the address when another job is opened or the job is closed;
  - what the job does: one sentence, and the full `description` in a fold;
  - the note ("Why it is off" for a switched-off job): saved to `jobs.<name>.note`
    when you leave the field. The page keeps what you type here and in Change schedule for each job until it is saved or
    cancelled: when the list is read again, filtered or shown at another width, while another job is open, and when the
    job's state can't be read or the job itself goes away. What could not be saved is said, with the name of the job;
  - "Needs attention" for a late, failed or degraded switched-on job: the failure
    streak, the error and the blocked tools;
  - facts as label and value rows: schedule, next run, source, runner, last success,
    30 days (completed, failed and interrupted runs add up to the number of runs; refused, missed
    and skipped ones are named apart as not started; [jobs.md](../jobs.md), "Run outcomes");
  - the last run, and the **run history**: the last 20 runs, newest first (when,
    trigger, outcome, duration, cost for Claude), each with its own log on demand
    (`GET /api/jobs/<name>?tail=200&run=<id>`, which reads only a log path run-state
    recorded for a run of this job, of any age);
  - a footer with the switch "Runs by itself" (writes `jobs.<name>.enabled`;
    switching on records the fire that just passed as skipped, so the job first runs at
    its next fire), Change schedule (writes `jobs.<name>.cron` and `timezone`; hourly, daily,
    weekdays, weekly or a cron expression, with the time picker) and **Run now**, which
    asks first, in the footer, for a Claude job. A job another scheduler runs has none
    of these.
- Module sources with `page: pulse` render below the list. (`pulse` is the config value;
  it means System > Jobs.)

<!-- WAVE: to be merged into the text above -->

# System > Jobs: the open job, and the schedules of other tools

This takes the place of "The open job" in [dashboard.md](../dashboard.md), "System", until the parts of that file are put together.

- **Restart needed** marks a job whose definition was edited or added since Dodd was started. Its row, its panel, the counts and Run
  now go by the definition that runs until then.
- **The open job** (`?job=<name>`, frames `0047`, `0049`; `components/jobs/job-kind.tsx`) is a record of the page kit. From top to bottom:
  - its name, state, source and what runs it, by the same rules as the row;
  - **Needs attention**, only when something is wrong: failed (how often in a row, and why), late, a schedule or a definition that
    can't be used, tools that were refused to the agent, a restart that is needed. A job whose definition breaks while Dodd runs does
    not start by itself until the file is correct. If the name is defined twice and one definition can be used, it goes on starting by itself, until the restart by the definition that Dodd read when it
    started. For a job that is off it says that instead;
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
  "Pause all jobs" is not there, and a question that it had asked is closed.
- **What came of it is said**, also to a screen reader: how a run of Run now ended, and that a schedule was saved.
- **On a narrow list** (up to 750px) only the sources have a header. One of a purpose is there while its jobs are folded away, and stays
  after it was opened by hand, so that it can be folded again.
- **No answer to Run now** (the connection broke, or a proxy gave up waiting) is told as "the job may be running", not as "not run".

## Schedules that other tools keep

Claude Code, Codex and T3 Code can run work on a schedule of their own. The list shows those of this computer after Dodd's jobs, so that
one page says what runs by itself. Dodd doesn't own them: it switches none, starts none and writes nothing. Where they are read is in
[jobs.md](../jobs.md) (`GET /api/jobs/outside`); the rows and their words are `apps/control-plane/lib/outside-rows.ts`.

- **Three groups** at the end: "Scheduled in Claude Code", "Scheduled in Codex", "Scheduled in T3". A row has the tool, the name, On or
  Off, when it runs in words, the next run ("none known" where the tool doesn't say it) and where it is edited, as plain text. The time is
  that of the schedule's own zone, which is named where the clock of the workspace says another time; for "Every hour at :05" only where
  the two are not whole hours apart.
- **A tool with none** has no group. In a workspace that several people share there are no groups: they would be the server's.
- **A tool that can't be read**, as a whole or in part, has its group with an alert, the reason and Retry, above the schedules that could be
  read. Its number then is "2+", or "–" where none could be read, never 0, and the count of the list has a "+". Where a
  filter or the search finds nothing else, that count is "–", too, and the list says "None of the jobs that could be read". The other groups and
  Dodd's jobs stay as they are. While `dodd.config.yaml` can't be used, nobody knows whether the workspace is a shared one, so all three
  say that they can't be read.
- **An open one** (`?job=<tool>:<id>`, such as `?job=codex:nightly`; `components/jobs/OutsidePanel.tsx`) says what it runs (the first line
  of its prompt), when, its next run and where it is edited. An address whose schedule is gone says "There is no job …"; where its tool
  can't be read, it says that instead.
- **Search and filters** take these rows as the others. Source has `claude-code`, `codex` and `t3`, also where a tool has none. They count
  as Runner: Agent, and as On or Off, never as Failing: Dodd doesn't know how their runs went. The numbers in the menu and on the Overview
  are of Dodd's own jobs.

**In the page kit** (`ListPage`, dashboard.md, "A list"): in a list of two levels a group whose `head` returns null has its rows right under
the outer header, and an outer group in `within.last` can stand without a row (`stands`), with an alert under its header (`top`), where its
source can't be read.

In the end-to-end suite (dashboard.md, "End-to-end suite"):

| # | Flow | Covers |
| --- | --- | --- |
| 7 | `system.jobs` | The open job: its runs with their logs, switch off and on, Run now |
| 33 | `jobs.*` | The Jobs list: groups, states, schedules in the workspace's zone, old addresses, the read every minute with typed text, the switches, the scheduler's states, what can't be read, and Retry on a phone ten times. The open job: ways in and out, typed text, the switch and Run now with their questions, its runs and their logs. Its own server and workspace |
| 33 | `jobs.outside.*` | The schedules of Claude Code, Codex and T3: groups, words, the panel and its addresses, a tool that can't be read and Retry, one with none, search and filters, 360 and 390 px. Its own server, with made-up stores of the tools |
