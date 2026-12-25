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
  (`degraded` in the run history). A job that was added since Dodd was started reads *Restart needed* instead (see below). *Failing* is a job that this scheduler runs, that is on and whose latest run failed. No job is Late while the
  scheduler is off or the jobs are paused, since nothing was due to start it.
- **What runs it.** "Agent · claude" spends tokens and says so; "Script · node" does not.
- **Schedule** in words, at the time it is in the zone of the workspace (this computer): a job kept as 08:05 UTC reads "Daily at 10:05"
  in a zone two hours ahead. Where that can't be said in the same words, it is the job's own time with its zone. A job that is off reads
  "Would run daily at 07:00" and has no next run.
- **Address:** `q` (every word, in the name, id, what it does, purpose, group, source or your note), `status` (failing, on,
  off), `source`, `runner` (agent, script) and `job`, the open one. Older addresses lead to the new ones: `/pulse`,
  `?tab=jobs`, `?jq=`, `?jstate=` and `?jrunner=`. `?tab=activity` is Activity > Feed. `?filter=` belongs to a pack's list under the jobs; when that list has moved to the pack's own page, the
  address opens Jobs without it. Three of them have no filter of the same kind:
  - `?jcat=<category>` becomes a search for that word (`q`), added to what `?jq=` searched for. The search reads the
    category, so it finds every job of that category, and also a job that has the word elsewhere, such as in its name.
  - `?jstate=elsewhere` becomes `status=elsewhere`. The page shows no job and says `Status has no "elsewhere"`, with
    **Clear filters**. A job that runs elsewhere reads "Runs elsewhere" in its row.
  - `?jgroup=` is dropped. The list is grouped by where a job comes from and what it is for.
- **Read again** every minute while the page is visible; "Updated 1 min ago" beside the title says how old it is. What is
  open, typed or focused stays. The page first asks `GET /api/health?scope=web`: without an answer, or with one from another
  build, nothing is loaded, and after 5 minutes the line says "Not updated for 6 min". The next click loads the new build.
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
- **Restart needed** marks a job whose definition was edited or added since Dodd was started. Its row, its panel, the counts and Run
  now go by the definition that runs until then.
- Module sources with `page: pulse` stand below the list, as rows of the same kind: a group for each source, 50 at a time, and an open
  record with everything that the source sent (`?row=<source>:<key>`; [pack-pages.md](pack-pages.md)). They have no search here. (`pulse` is
  the config value; it means System > Jobs.)
- **On a narrow list** (up to 750px) only the sources have a header. One of a purpose is there while its jobs are folded away, and stays
  after it was opened by hand, so that it can be folded again.

## The open job

- **The job** (`?job=<name>`, frames `0047`, `0049`; `components/jobs/job-kind.tsx`) is a record of the page kit. From top to bottom:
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
- **No answer to Run now** (the connection broke, or a proxy gave up waiting) is told as "the job may be running", not as "not run".

## Schedules that other tools keep

Claude Code, Codex and T3 Code can run work on a schedule of their own. The list shows those of this computer after Dodd's jobs, so that
one page says what runs by itself. Dodd doesn't own them: it switches none, starts none and writes nothing. Where they are read is in
[jobs.md](../jobs.md) (`GET /api/jobs/outside`); the rows and their words are `apps/control-plane/lib/outside-rows.ts`.

- **Three groups** at the end: "Scheduled in Claude Code", "Scheduled in Codex", "Scheduled in T3 Code". A row has the tool, the name, On or
  Off, when it runs in words, the next run ("none known" where the tool doesn't say it) and where it is edited, as plain text. The time is
  that of the schedule's own zone, which is named where the clock of the workspace says another time; for "Every hour at :05" only where
  the two are not whole hours apart, or where it runs on some days only.
- **A tool with none** has no group. In a workspace that several people share there are no groups: they would be the server's,
  and an address of such a schedule says that this workspace doesn't read these tools.
- **A tool that can't be read**, as a whole or in part, has its group with an alert, the reason and Retry, above the schedules that could be
  read. Its number then is "2+", or "–" where none could be read, never 0, and the count of the list has a "+". Where a
  filter or the search finds nothing else, that count is "–", too, and the list says "None of the jobs that could be read". Where only a prompt can't
  be read, every schedule is there: the alert says so, and the numbers have no "+". The other groups and
  Dodd's jobs stay as they are. While `dodd.config.yaml` can't be used, nobody knows whether the workspace is a shared one, so all three
  say that they can't be read.
- **An open one** (`?job=<tool>:<id>`, such as `?job=codex:nightly`; `components/jobs/OutsidePanel.tsx`) says what it runs (the first line
  of its prompt), when, its next run and where it is edited. An address whose schedule is gone says "There is no job …"; where its tool
  can't be read, it says that instead.
- **Search and filters** take these rows as the others. Source has `claude-code`, `codex` and `t3`, also where a tool has none. They count
  as Runner: Agent, and as On or Off, never as Failing: Dodd doesn't know how their runs went. The numbers in the menu and on the Overview
  are of Dodd's own jobs.
