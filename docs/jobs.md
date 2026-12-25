# Jobs and the scheduler

A job is a folder in a module: `<module>/jobs/<job>/`. The folder name must equal
the job's `name`. It holds a `config.yaml` and, for a Claude job, a `prompt.md`;
a node job can keep its script there too.

There are two runners:

| Runner | Runs | Costs |
| --- | --- | --- |
| `node` | `exec.command` with `exec.args`, as a child process | nothing |
| `claude` | `claude -p` with the rendered `prompt.md` and a scoped tool list | tokens |

Both runners hand a job only the variables it needs ([What a job gets from the
environment](#what-a-job-gets-from-the-environment)), including for CLI-triggered jobs.

Report jobs write markdown to
`content/ops-runs/<job>/<YYYY-MM>/<YYYY-MM-DD>-<job>.md`, and the Library shows it.
Cache-writer jobs write under `.dodd/cache/` for the dashboard to read.

## config.yaml

Schema: `packages/job-config/src/schema.ts`. Validate every definition with:

```bash
pnpm --filter @dodd/job-config validate
```

A node job:

```yaml
name: inbox-digest
description: Daily rollup of today's reports
type: cache-writer           # report (default) | cache-writer
display: { name: "Inbox Digest", label: "ID", color: "#a3e635" }
frequency: daily
time: "22:45"
timezone: Europe/London
runner: node
model: none                  # required, and must be none for node jobs
exec:
  command: node
  args: ["send-digest.mjs"]
  base: job                  # cwd base: job = this folder, code = the core root (default)
timeoutMin: 5
enabled: true
managedBy: jobs
```

A Claude job:

```yaml
name: daily-briefing
display: { name: "Daily Briefing", label: "DB", color: "#f59e0b" }
frequency: daily
time: "10:00"
timezone: Europe/London
output: content/ops-runs/daily-briefing/YYYY-MM/YYYY-MM-DD-daily-briefing.md
runner: claude
model: default               # default = no --model flag; or a model id
allowedTools:                # built-in tools; writes must be path-scoped
  - Read
  - Edit(content/ops-runs/daily-briefing/**)
capabilities:                # logical MCP tools, mapped in dodd.config.yaml
  - slack.read_channel
timeoutMin: 20
enabled: false               # say this explicitly: the schema default is true
ingestsExternalContent: true
managedBy: jobs
```

### Fields

**Who and what**
- `name`: must equal the folder name.
- `description`: free text on how the job works. System > Jobs shows it in the job's
  detail panel.
- `type`: `report` (default) or `cache-writer`.
- `display`: `{name, label, color, summary}`. `name`, `label` and `color` are
  required; this is how System and the Library show the job.
  - `summary` is optional, at most 200 characters: one plain sentence on what the
    job does for the user, shown under its name on System > Jobs.
  - Without it, System shows the first sentence of `description`.
  - `category` is optional, at most 40 characters: the kind of work the job
    does. System > Jobs groups the jobs of a source by it. The
    core's jobs use `Learning loop`, `Inbound`, `Reports & digests`,
    `Maintenance` and `CI & monitoring`; packs add their own (such as
    `Integrations & auth`). A workspace can set another with
    `jobs.<name>.category` in `dodd.config.yaml`.
  - `group` is optional, at most 40 characters: the context, the jobs that
    belong together. The open job on System > Jobs shows it, and the search finds it.
    The core's jobs set four: `Learning loop`, `Inbound`, `Reports` and
    `Repos & releases`. Without `group` the job's module is its group, written
    as words (`teamcity-ci` becomes "Teamcity CI"), so jobs of one module sit
    together whatever their categories. A workspace can set another with `jobs.<name>.group`
    in `dodd.config.yaml`. Group is where a job belongs; category is what kind
    of work it does.

**When**
- `frequency` (`hourly`, `daily`, `weekly`, ...) with `time` (`HH:MM`, or `:MM`
  for hourly) and `day_of_week`. An explicit `cron` wins over these.
- `timezone`: required, an IANA name. A workspace can read the schedule in another zone with
  `jobs.<name>.timezone`, and set another schedule with `jobs.<name>.cron`. Write the time you mean plus the
  name of its zone; never convert ([configuration.md](configuration.md)). Moments that code writes (runs,
  created, captured) stay in UTC.
- `runIsoWeeks: even|odd`: makes a weekly job biweekly. Off weeks are recorded
  as skips.
- `graceMin` (default 30): how long past a fire before System calls the job late.

**How**
- `runner`: `node` or `claude`.
- `model`: required. Node jobs use `none`.
- `exec`: `{command, args, cwd, base}`, node only.
- `allowedTools`: the security contract for a Claude job. It must be non-empty,
  and writes must be scoped (`Edit(path/**)`).
- `capabilities`: logical MCP tool names. They must be declared in the module
  manifest's `requires.capabilities`.
- `timeoutMin` (default 20): the run fails at the limit. The runner attempts to
  stop the process tree and verify cleanup before returning.

**Safety**
- `ingestsExternalContent: true`: the job reads text from outside (Slack, email,
  web). Bash and unscoped writes are then refused at load.
- `trustedFixedPrompt: true`: the only way to get Bash and bypass permissions.
  Use it only for a fixed prompt in the repository that takes no outside text.

**Ownership**
- `managedBy`: who runs the job. Only `jobs` jobs are scheduled here. The default
  is `cowork`, kept for jobs that run elsewhere, so a new job must say
  `managedBy: jobs`.

**Defaults**
- `enabled`: the default only. The switch is `jobs.<name>.enabled` in
  `dodd.config.yaml`. The schema default is `true`.

**Output**
- `output` / `outputs`: documentation and validation; the job writes its own files.

## Prompts and templating

`prompt.md` is the complete prompt. No org or personal values belong in a core
module's prompt; use placeholders:

| Placeholder | Value |
| --- | --- |
| `{{config.<key>}}` | The module's effective config (manifest default overlaid by `modules.<name>.config`). |
| `{{workspace.root}}` | The workspace folder. |
| `{{workspace.identity.name}}`, `.email`, `.initials` | From `identity`. |
| `{{capability.<name>}}` | The mapped tool id, when the prompt must name a tool. |
| `{{date}}` | The run date. |

The runner renders the prompt to `.dodd/jobs/prompts/<job>.md` for each run. An
unresolved placeholder, a missing required config value, or an unmapped
capability fails the run before Claude starts. Answers from the decisions queue
addressed to the job are appended to the prompt. A successful run acknowledges
the answers it received. A replacement saved during the run stays pending for
the next run.

Write output paths in prompts as workspace-relative paths
(`content/ops-runs/<job>/YYYY-MM/YYYY-MM-DD-<job>.md`), never relative to the job
folder.

## How a Claude job runs

`packages/claude-runner` spawns:

```
claude -p <preamble + rendered prompt>
  --permission-mode dontAsk          # bypassPermissions only with trustedFixedPrompt
  --allowedTools <allowedTools + mapped capability ids>
  [--model <model>]
  --add-dir <workspace> [--add-dir <core>]
  --output-format json
```

- The CLI is `DODD_CLAUDE_BIN`, else `claude` on PATH.
- No `--mcp-config` is passed. MCP tools come from your user-level Claude Code
  connections, so a job sees the same servers you do.
- The JSON result gives cost and token use, recorded in run-state.
- Tool calls the permission rules refused (`permission_denials`) mark the run
  **degraded**, even when it succeeded. Check System > Jobs for them after the first run.

## How a node job runs

The command runs with `cwd` at the job folder (`base: job`) or the core root,
plus these environment variables:

- `DODD_WORKSPACE_ROOT`
- `DODD_JOB_NAME`
- `DODD_JOB_DIR`
- `DODD_MODULE`
- `DODD_JOB_DIRS`
- `DODD_MODULE_CONFIG` (JSON)

The scheduler does not load `.env`: a script that needs secrets reads
`<workspace>/.env` itself, as the Inbound and notification pack jobs do.

## What a job gets from the environment

A job gets the variables Dodd was started with, except those that hold a secret and
that it does not name. A secret is known by its name (`..._TOKEN`, `..._KEY`,
`..._PASSWORD`, `..._WEBHOOK_URL`, `DATABASE_URL` and the like), by a login inside an
address, or because another module declares it. Upper and lower case count the same.

These come through:

- **What the module declares** in `requires.secrets` of its `dodd.module.yaml`.
- **What the module's files name.** A name that stands in a script, a prompt or the job's
  settings counts as declared, so an older module works unchanged. The files a pack shares
  between its modules count too, and so does a script outside the module that the job starts
  or loads; another module's folder only when this one uses it.
- **What the job's program needs.** A Claude job gets `ANTHROPIC_*` and `CLAUDE_*`, a Codex
  job `OPENAI_*` and `CODEX_*`, and both what their own configuration names, such as
  `${SERVER_TOKEN}` in `.mcp.json`. A script gets the same for each program it calls (`claude`,
  `codex`, `npm`, `git`, `gh`), and for the usual packages of Anthropic, OpenAI, Google, AWS and
  Cloudflare, which read their key themselves.
- **What you list** under `jobs.<job>.secrets` in `dodd.config.yaml`. This is for the rare
  script that reads a name which stands nowhere in its module.

The run's log says by name, never by value, what was kept back. If a job misses a key after
an update, look there first. If Dodd could not read a place that can name a secret, such as
a damaged `dodd.config.yaml`, the job gets the other names too, and the log says so. The dashboard and the scheduler get what any installed module
names; for what they did not get, start Dodd again from its window after you installed the
module that needs it.

Exit code 0 is success. Standard output and error go to the run log.

On Windows, scheduled and Run now jobs normally run in a Job Object. If its
helper fails setup before acknowledgement, the runner logs one warning and
launches jobs directly for the rest of that process. A helper that fails after
acknowledgement but before confirming process assignment fails the current run
and switches subsequent runs to direct launches. A timeout or cancellation
after acknowledgement stops the helper and its Job Object if the helper does
not respond to cancellation.

Direct launches verify parent links within each process snapshot and check
creation times before stopping tracked descendants. After the root exits, the
runner checks for remaining tracked members. A wrapper can exit before the
first snapshot and leave descendants the runner cannot identify. If the runner
could not observe the root or inspection is blocked, a completed run records a
cleanup warning and keeps its exit status. A timeout or cancellation reports
unverified cleanup as a failure when the tree cannot be verified.

## The scheduler

`services/jobs`, run by the launcher as a supervised `scheduler` process beside the
dashboard, or booted inside the dashboard (`DODD_SUPERVISOR=0`, or a dashboard started
without the launcher). A dashboard started with `DODD_SCHEDULER=0` shows scheduling as
running while another live process holds the lease.

### One scheduler per workspace

Before it dispatches anything, the dashboard's scheduler takes the workspace's
scheduler lease: `.dodd/run/scheduler.lease.json`, backed by a writer lock in Node's
built-in SQLite module on `scheduler.lease.json.lock`. The supervised scheduler role
(`ops/scripts/service-supervisor.mjs`) takes the same lease, so in any mix of
dashboards and supervised schedulers on one workspace, at most one dispatches.

- **Owner:** the lease is free, so this dashboard runs the scheduler and refreshes the
  record every 10 seconds.
- **Standby:** another live process holds the lease, such as a second dashboard on the
  same workspace or a supervised scheduler. Either contender logs the owner's PID,
  retries every 30 seconds and takes over once the lease is free. The operating system releases the lock when
  a process dies, including a hard kill, so a crashed owner is replaced on the next
  retry. A live but stalled owner keeps it. System > Jobs shows the standby, and jobs
  still run in the owner. Doctor warns if no live owner is dispatching or if
  the lease record is unreadable.
- **Off:** `DODD_SCHEDULER=0` never touches the lease. A Node without built-in
  `node:sqlite` (older than the supported Node 24) cannot take the lease: the
  dashboard logs why, keeps serving, and does not dispatch scheduled jobs, and System >
  Jobs and doctor (`node:sqlite` and `scheduler` rows) say so. Run now still works.
  If `startScheduler` fails, the lease is released and the dashboard keeps serving
  without a scheduler until it restarts.
- **Stop:** a stop request or three consecutive lease refresh failures block further
  dispatch, including during startup catch-up. The scheduler records any active job's
  outcome, closes the run-state database and releases the lease in that order. A
  scheduled run the stop cuts short is recorded as interrupted and is not run again
  at the next start (Run now re-runs it). Before this change a graceful stop or Ctrl-C
  recorded it as cancelled and the next boot ran it again.
  The dashboard requests cancellation immediately. If Next exits during the
  drain, a synchronous exit handler records the interrupted run before the OS
  releases the lock. The supervised role allows two seconds for the active job
  to finish before requesting cancellation.

`GET /api/health` reports the state (`roles.scheduler.state`: owner, standby,
disabled, refused, failed) and the lease owner's pid. `GET /api/jobs/pause` carries the
same state as `scheduler`. Neither one exposes paths or lease ids.

### On start

1. Discover modules and job definitions. **A new or renamed definition needs a
   dashboard restart.** Edits to `dodd.config.yaml` do not.
2. Mark runs left `running` by a previous process as failed, and clear a stale
   lock. After a hard kill or an exit that could not write run-state, the next
   lease owner records abandoned scheduled runs as interrupted and accounts for
   the exact slots recorded for those runs. A delayed run leaves the following
   slot eligible for catch-up. An interrupted row from an older version without
   a recorded slot remains eligible for catch-up.
3. Plan each job that is switched on, scheduled here (`managedBy: jobs`), and has
   a valid schedule:
   - **seed**: never seen; record the next fire and the fire that already passed
     (as skipped), do not run. The next start finds nothing to catch up;
   - **handled**: the last scheduled period already has a success, skip, or an
     interruption recorded at lease handover;
     refresh the saved next due time from the effective schedule without running;
   - **skip**: an off week of a biweekly job;
   - **catch-up**: the last period is still unhandled. Run it once now.
     An ordinary failed run remains eligible for catch-up at the next start.
4. Register the cron for each job, in its timezone.

### While running

- Every 30 seconds it re-reads schedule overrides and pause. Changes apply without
  a restart. Registration and the periodic sweep repair stale next due metadata
  for an already-handled period (for example after a daily-to-weekly hand edit).
  They do not advance an unhandled or failed period to hide a genuinely missed fire.
- Every 15 minutes it sweeps for a fire that never happened: a period with no
  run row at all. A failed run is not retried by the sweep; that waits for the
  next start.
- One run at a time. The lock is `.dodd/jobs/jobs.lock` (pid, stale after 60
  minutes). A cron fire and Run now cannot double-run.
- There are no automatic retries. After three failures in a row the brief (`dodd_brief`) names the job
  under "Needs you" as failing, until a later run ends well or is skipped.
- A run still `running` after 30 minutes is named there as stuck.
- At each fire, a switched-off job is skipped without a run row. A paused fire is
  recorded as a skip.

### Switching a job on

A fire while a job is off leaves no run row. So when the job is switched on, the
most recent scheduled time looks missed, and the next sweep or start would run
it.

To prevent that, `setJobEnabled` (the System > Jobs switch and `jobs enable`) does two
things when a job goes from off to on:

- it re-seeds the next fire;
- it records the fire that just passed as skipped, with the reason "switched on".
  Schedule changes and resume work the same way.

The first run is therefore the next scheduled fire. For example, a job switched
on at 10:30 with a daily 10:00 schedule first runs tomorrow at 10:00. To run it
sooner, use **Run now**. Saving a job that is already on settles nothing.

Switching on by editing `dodd.config.yaml` by hand does not settle anything,
so the passed fire can still run within 15 minutes.

### Reads for the Jobs page

The switch also keeps **on since**: the time a job last went from off to on,
in the table `job_switches` of `run-state.db`. A job that was on before this
record, or was switched by editing the file, has no date (or keeps an older
one); none is guessed from the run history. The date can also be older than the
last switch in two cases: the job was switched in an older Dodd after going
back to it, or the run database was locked during a switch.

Four routes only read, with the same access as the other job reads. Each names
what it can't read instead of showing it as empty; `facts` counts the folders of
job definitions it isn't allowed to look into.

| Route | What |
| --- | --- |
| `GET /api/jobs/facts` | Per job: `failing` (on, and its latest run failed), `onSince`, `lastTokens` (input and output tokens of the last run of an agent job that reported them; no cache tokens) and `runner` (`agent` or `script`). After an edit of a definition they go by the one the scheduler runs until the restart, as the list does. |
| `GET /api/jobs/<name>/log?run=<id>&from=<byte>` | A run's whole log in parts of up to 1 MB, cut at a line end. Pass `next` as `from` until it is `null`. Without `run`, the latest run. `about` says what the run was (outcome, trigger, start, duration, exit code, cost, error) and `path` where its log file is. It goes by the run history, so a run is found also when the job's definition is broken or gone. |
| `GET /api/jobs/record?id=<name>` | One job for the panel of System > Jobs: its row, its last 20 runs, since when it is on and the tokens of the last agent run. With `<tool>:<id>`, one schedule of `GET /api/jobs/outside`. |
| `GET /api/jobs/outside` | Shown at the end of System > Jobs, too. What Claude Code, Codex and T3 Code on this computer run on their own schedule: title, the prompt's first line, when, on or off, next run. Each tool is `ok`, `none` or `unreadable`; `whole` says that only a prompt is, and no schedule is missing. |

The outside schedules come from the files the tools' own apps write, and only
these: the Claude desktop app's `claude-code-sessions/*/*/scheduled-tasks.json`
(not Cowork, cloud routines or a session's own `/loop`), Codex's
`automations/<id>/automation.toml` and `sqlite/codex.db`, and T3 Code's
`userdata/statev2.sqlite`. A shared or staging workspace reads none of them.
The files' formats belong to the tools and can change; a form Dodd doesn't know
shows as `unreadable`. A schedule whose rule Dodd doesn't understand as a whole
reads "Custom schedule" and gets no next run worked out here. A linked folder of
an account or an automation is not followed, and what is in it is not named.

Reading makes no file in a tool's folder. A database (with its `-wal` or
`-journal`) of up to 64 MB is copied to a private temporary folder, read there
and removed, so the tool's own file is never opened as a database. A larger one
is read where it lies: through a read-only connection while its `-wal` and `-shm`
both stand, as unchangeable while it is closed, and not at all after a crash,
until the tool has been started once. The read-only connection leaves its mark as
a reader in the `-shm`, as every reader does. In one rare case a file can appear: a large
database whose tool closes at the very moment it is opened keeps an empty `-wal`
and a `-shm` until the tool next closes it.

## State and logs

| Path (in `.dodd/jobs/`) | What |
| --- | --- |
| `run-state.db` | SQLite. Table `job_runs` holds one row per run: trigger, status, start and end times, scheduled slot when known, exit code, cost, tokens, denials. Table `jobs_state` holds per-job next due, last run and last success. |
| `logs/<job>/<runId>.log` | The full output of one run. |
| `scheduler.log` | Boot, plans, fires, sweeps. Rotated at 2 MB. |
| `prompts/<job>.md` | The last rendered prompt. |
| `jobs.lock` | The run lock. |

### Run outcomes

A run's outcome is derived from its status and recorded reason (`runOutcome` in
`@dodd/jobs`; no stored column). The open job on System > Jobs counts them in its 30-day line, and `jobs list` prints the last run's:

| Outcome | Recorded as | Run again? |
| --- | --- | --- |
| `completed` | `success` | No. |
| `failed` | `failed` (exit code, timeout, spawn or cleanup error) | Once, at the next boot. |
| `interrupted` | `failed` with `interrupted: …`: a scheduled run a lease-owning scheduler (the dashboard's or the supervised one) did not see through, whether a crash or kill (reconciled at the next start) or a stop that cut it short and cancelled it cleanly (graceful stop, Ctrl-C, `stop-running`, `dodd update`, on every platform), or a run its process left unfinished (settled when that process starts again). Also `cancelled during scheduler shutdown` from a scheduler without the lease (standalone `jobs start`) or a cancelled manual run. | The lease-owned kind is never re-run automatically; it counts as handled for its slot. Re-run it with Run now. A standalone cancellation is retried once at the next boot. |
| `refused` | `failed` with `refused: …`: preparation refused before anything was spawned (an unresolved capability or prompt placeholder), or the run lock was busy (`refused: run lock busy`, see below) | Preparation: once, at the next boot. Lock busy: the slot is retried by the next sweep or boot. |
| `missed` | `skipped` because jobs were paused at its fire, or its fire was settled as not run on resume or a schedule change | No. |
| `skipped` | `skipped` by plan (a biweekly off-week), or the fire that had passed before the job, or its pack, was switched on | No. |
| `running` | `running` | In flight. |

A run that finds the run lock held by another process does not run. It leaves one
`refused` record (`failed`, `refused: run lock busy`) for its scheduled slot, however often
the slot is refused again; a manual trigger leaves one per refusal. The record is neither
handled nor attempted, so the next sweep or boot still retries the slot, and it is not a
failure: failure streaks, the 30-day failed count and the job's last run leave it out
(it counts under `refused` outcomes; System > Jobs draws it as a skipped run, and `/api/pulse` leaves it out of `runs_30d` and `failures_30d`).

A run left `running` by a process that ended without recording an outcome is settled
when its owner starts again. The dashboard settles manual runs (Run now runs in the
dashboard) when it starts; the scheduler settles every kind when it starts. A run
whose job still holds the run lock (`jobs.lock`) in a live process is in flight and is
never settled, so a scheduler restart leaves a dashboard's live Run now alone. At
these starts the lock's holder is verified: a pid that now belongs to a process the OS
started after the lock was taken (the holder died and its pid was reused) does not
count, and the scheduler clears that lock. A lock held by the starting process itself
still counts: a dashboard runs Run now in its own process, and its embedded scheduler
can start while that run holds the lock.

Edges of the derivation:

- A lease-owned scheduled run that a stop cancelled and whose process tree could then
  not be verified ended is `interrupted` with the reason `interrupted: stopped by the
  scheduler; process cleanup not verified`. Like any interrupted slot it is handled and
  never re-run automatically (a re-run could overlap leftover processes), and it carries a
  warning over the last 30 days: the open job's 30-day line on System > Jobs, a `warning:` line per job under `jobs list`, and
  `jobs.cleanupNotVerified` (a count) in `GET /api/health`.
- A run that fails on its own, a spawn error, or a cleanup error outside a stop keeps
  its reason and shows as `failed`; a scheduled slot recorded that way is retried once
  at the next boot. A manual run or a standalone `jobs start` cancelled by a stop keeps
  `cancelled during scheduler shutdown`.
- A run whose preparation refused before this classification existed has no `refused: `
  prefix and stays `failed`; only runs recorded since then show as `refused`.

## CLI

Run these from the core, with `DODD_HOME` set to the workspace:

```bash
DODD_HOME=<workspace> pnpm --filter @dodd/jobs jobs list           # jobs, state, enabled
DODD_HOME=<workspace> pnpm --filter @dodd/jobs jobs plan           # what a start would seed / catch up / skip
DODD_HOME=<workspace> pnpm --filter @dodd/jobs jobs trigger <job> --dry   # print the command (final tool list) and the rendered prompt's path, run nothing
DODD_HOME=<workspace> pnpm --filter @dodd/jobs jobs trigger <job>  # run now (a Claude job spends tokens)
DODD_HOME=<workspace> pnpm --filter @dodd/jobs jobs enable <job>   # same as the System > Jobs switch
DODD_HOME=<workspace> pnpm --filter @dodd/jobs jobs disable <job>
DODD_HOME=<workspace> pnpm --filter @dodd/jobs jobs backfill-usage [--dry]   # fill cost/tokens from old logs
```

On Windows PowerShell, set the variable first with `$env:DODD_HOME = "<workspace>"`.

`jobs start` runs the scheduler on its own, without the dashboard. Do not run it
while the dashboard's scheduler is running.

## Adding a job

1. Pick a module, or create one with a `dodd.module.yaml`
   ([modules-and-packs.md](modules-and-packs.md)).
2. Create `<module>/jobs/<job>/config.yaml`, plus `prompt.md` or a script. The folder
   name must equal the job `name`.
3. For a Claude job:
   - declare its capabilities in the manifest's `requires.capabilities`;
   - map them in `dodd.config.yaml` `capabilities`;
   - name a tool in the prompt as `{{capability.<name>}}`, never as a raw `mcp__…`
     id;
   - set `enabled: false` in the definition.
4. For a report job, write the output path in both the prompt and the config's
   `output:` as workspace-root-relative:
   `content/ops-runs/<job>/YYYY-MM/YYYY-MM-DD-<job>.md`. A path relative to the job
   folder once misfiled reports. The month folder is created on the first write.
5. Keep org and personal values out of a core module's prompt: use
   `{{config.<key>}}`, `{{workspace.*}}` and `{{date}}`.
6. Run `pnpm --filter @dodd/job-config validate`, then `jobs trigger <job> --dry`.
7. Restart the dashboard so the scheduler discovers the job.
8. Run it once from System > Jobs, then read the output and the run's denials, not only its
   status.
9. Switch it on in System > Jobs or with `jobs enable`. It first runs at its next
   scheduled fire.

### What needs a dashboard restart

The scheduler reads job definitions once, when the dashboard starts
(`instrumentation.ts`).

- **Restart** after adding, renaming or removing a job, after changing anything in
  a definition's `config.yaml` (schedule, runner, `exec`, `allowedTools`,
  capabilities), after changing `moduleRoots`, and after changing scheduler code
  (`services/jobs`).
- **No restart** for `dodd.config.yaml` `jobs.<name>.enabled`, `cron` and
  `category`, `group` or `scheduler.paused` (re-read every 30 seconds), for a `prompt.md`
  (read at each run), or for dashboard pages (hot reload).
- System > Jobs lists the definitions that are on the disk now, but the state of a job
  (schedule, on or off) comes from the ones the scheduler read at its start. The page's data
  says which jobs wait for a restart (`restart` in `apps/control-plane/lib/pages/jobs.ts`):
  `changed` when the job's `config.yaml` is another one since the start, `added` when the job
  wasn't there then or couldn't be used. Until then the scheduler runs a changed job as it was,
  and doesn't run an added one. A job that was removed leaves the list at once and isn't run
  any more. When another process runs the jobs, both come from what this dashboard read when it
  first needed the jobs.

### Proving a change left the jobs alone

```bash
pnpm --filter @dodd/jobs jobs snapshot --out before.json   # before the change
pnpm --filter @dodd/jobs jobs parity before.json           # after it
```

Any difference in a job's invocation, tools, prompt or schedule is listed.

## Core modules and their jobs

| Module | Job | Runner | Default | Schedule | Notes |
| --- | --- | --- | --- | --- | --- |
| `github` | `task-pr-drift` | node | off | daily 09:15 | Also the GitHub source of Inbound and the `review-requests` rule of the brief (config: `owner`). The job groups linked PR states and waiting context per open task and asks what acceptance work remains. Task status stays manual. Unchanged terminal states are acknowledged once, with seven-day snooze available; changed states can ask again. Lookups are cached, bounded and partial failures visible. Does nothing without `gh` ([tasks-and-mcp.md](tasks-and-mcp.md), "Code work fields and PR drift"). |
| `dodd-improve` | `dodd-improve-weekly` | claude | off | weekly 10:00 | Reviews session logs and an optional `backlogFile`. Proposes lessons in a `lesson-candidates:` block and changes to Dodd in an `improvement-candidates:` block. The workspace can choose Claude Code or Codex and configure the model, effort and prompt. See [configuration.md](configuration.md). |
| `dodd-improve` | `proposals-intake` | node | on | daily 07:35 | Fills the queue of ideas (Review) from `improvement-candidates` in session logs and reports ([shipping.md](shipping.md), "Ideas from sessions"). Config `proposalsRepo` and `ghUser` (both optional; `ghUser` is the account Review posts issues as). |
| `dodd-improve` | `lessons-intake` | node | on | daily 07:30 | Fills the lesson queue from session logs, improvement reports and new memories ([lessons.md](lessons.md)). Config `memoryDir` (optional), `maxNewPerWeek` (default 5: new candidates offered per rolling 7 days; the rest are held back) and `expiryDays` (default 30). |
| `dodd-improve` | `maintenance-review` | node | on | monthly, the 1st at 09:30 | Read-only report for `dodd:maintain` covering lesson triggers, both queues, project knowledge, stale content and cleanup candidates. It also reports knowledge health findings for lessons, known issues, session logs, sources and instruction load ([lessons.md](lessons.md), "The monthly maintenance review"). Config `staleMarkers` and `reviewDays` (both optional). |
| `updates` | `release-check` | node | on | daily 08:05 | Fetches the release tags of the core and each pack (refs only), so System > Versions and updates and the brief show a waiting release ([shipping.md](shipping.md), "Dev, staging and prod on one machine"). Also fetches each repo's release branch (`stage`, else the default branch) into the private ref `refs/dodd/release-check/<branch>` and records the merged PRs no release has yet, and a release prepared but not finished, for "Waiting for a release" there. A failed branch fetch is recorded and never fails the job. Installs nothing. |
| `updates` | `council-queue-reporter` | node | off | every minute | Posts the required `dodd/council` status on merge-queue commits of `stage`, as the council GitHub App, from outside any workflow: it judges each queue group with the council gate and posts success or failure on the group commit, and posts nothing on a failed lookup. It also carries a PASS over to the new head of an approved pull request that only got `stage` merged into it, and with `councilSmallChanges: true` (off by default) approves small changes that need no review ([shipping.md](shipping.md), "Small changes without a review"). It needs the module config `councilRepo`, `councilAppId`, `councilAppBotId`, `councilAppBot` and `councilAppTokenCommand` (machine configuration with no defaults, never a repository value; the app is a separate status-only app that no authoring agent holds); the ruleset pins `dodd/council` to that app ([shipping.md](shipping.md), "Landing: merge queue"). It shares the scheduler's serial job queue: a fire while another job of the same process runs waits in that queue and runs right after it (a second fire for the same job is not queued twice), so the status can come later by as long as the job ahead takes; only a lock held by another process (a manual run, a second dashboard) gives a `refused: run lock busy` record, and the sweep retries that slot. Keep long jobs away from it. A status posted by the wrong app stops it until the council configuration changes or `.dodd/cache/council-queue-reporter/last-run.json` is deleted (`--dry-run` ignores that stop). Switch it on only when the app exists and the ruleset is applied. |
| `updates` | `scratch-sweep` | node | **off** | daily 04:40 | Deletes folders under `<os temp>/dodd-scratch` whose owner process is gone and that are older than 24 hours or past their `keep_until`, then holds the root under 20 GiB, oldest first (only folders with a valid owner marker). A folder with no valid marker waits until nothing in it has changed for 7 days. Never touches a running owner, a `keep_until` in the future, links, or anything outside that root. `node ops/scripts/scratch-sweep.mjs` is a dry run ([maintenance.md](maintenance.md), "Scratch folders"). |

The optional Jira, Slack and Calendar packs each supply a scheduled fetch job. Their documentation lists the workspace configuration and credentials.
