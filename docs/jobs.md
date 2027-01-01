# Jobs and the scheduler

A job is work that Dodd does on a schedule while it runs. There are two kinds:

| Runner | Runs | Costs |
| --- | --- | --- |
| `node` | A script | nothing |
| `claude` | `claude -p` with a prompt and a list of allowed tools | tokens. Those that come with Dodd are off; one you write is on unless it says `enabled: false` |

System > Jobs shows all of them, switches them on and off, and has **Run now**. Reports go to `content/ops-runs/<job>/<YYYY-MM>/<YYYY-MM-DD>-<job>.md`.

## The jobs that come with Dodd

| Job | Kind | At first | When (UTC) | What it does |
| --- | --- | --- | --- | --- |
| `release-check` | node | on | daily 08:05 | Looks for new releases of Dodd and its packs |
| `lessons-intake` | node | on | daily 07:30 | Collects lesson candidates ([lessons.md](lessons.md#the-queue)) |
| `proposals-intake` | node | on | daily 07:35 | Collects ideas for Dodd from session logs |
| `maintenance-review` | node | on | monthly, 1st, 09:30 | Lists what is stale; only reads |
| `dodd-improve-weekly` | claude | off | weekly 10:00 | Reads session logs, proposes lessons and changes ([settings](configuration.md#agent-settings-for-dodd-improve)) |

Packs bring more. Two jobs that only the maintainers of Dodd need are in no list until you switch them on ([shipping.md](shipping.md#what-only-maintainers-need)).

## config.yaml

A job is a folder in a module, `<module>/jobs/<job>/`, with `config.yaml` and a `prompt.md` or a script. The folder's name is the job's `name`. Schema:
`packages/job-config/src/schema.ts`. Check all with `node --import tsx src/validate-cli.ts` in `<core>/packages/job-config`, with `DODD_HOME` set to the workspace, or with
`node ops/scripts/doctor.mjs --ws <workspace>` in the core's folder (not `dodd doctor`, which leaves this check out). Both also warn of a job that is on but that the scheduler can't start, and say why: an unknown `timezone`, or a schedule it can't read. Such a job doesn't start by itself, but **Run now** works unless its zone is the problem. A job that is off gets no warning until `enable` ([CLI](#cli)) switches it on. A date that never comes, such as 30 February, isn't noticed. Nor is a job without `managedBy: jobs`: Dodd leaves it to another scheduler.

```yaml
name: inbox-digest
description: Daily rollup of today's reports
type: cache-writer           # report (default) | cache-writer
display: { name: "Inbox Digest", label: "ID", color: "#a3e635" }
frequency: daily
time: "22:45"
timezone: Europe/London
runner: node
model: none                  # always none for node
exec:
  command: node                # a name comes from PATH; a program in the start folder: ./name
  args: ["send-digest.mjs"]
  base: job                  # start in this folder; code = the core's folder (default)
outputs: [.dodd/cache/inbox-digest/last-run.json]
timeoutMin: 5
enabled: true
managedBy: jobs
```

```yaml
name: daily-briefing
display: { name: "Daily Briefing", label: "DB", color: "#f59e0b" }
frequency: daily
time: "10:00"
timezone: Europe/London
output: content/ops-runs/daily-briefing/YYYY-MM/YYYY-MM-DD-daily-briefing.md
runner: claude
model: default               # or a model id
allowedTools:
  - Read
  - Edit(content/ops-runs/daily-briefing/**)
capabilities:
  - slack.read_channel       # mapped to a real tool in dodd.config.yaml
timeoutMin: 20
enabled: false               # write it: the default is true
ingestsExternalContent: true
managedBy: jobs
```

The first example runs as it stands once `send-digest.mjs` lies beside it. The second needs a `prompt.md` beside it, `requires: { capabilities: [slack.read_channel] }` in its module's
`dodd.module.yaml` (else its definition is refused), and `slack.read_channel` under `capabilities` in `dodd.config.yaml` (else each run is refused).

### Fields

| Field | Rule |
| --- | --- |
| `display` | `name`, `label`, `color`; optional `summary` (one sentence, at most 200 characters), `category` and `group` (at most 40) |
| `frequency`, `time`, `day_of_week` | `hourly` (with a `time` of `:MM`), `daily` or `weekly`. For everything else write `cron`, which goes before them; `frequency` is still required |
| `timezone` | Required. A name such as `Europe/London`. Write the time you mean there |
| `runIsoWeeks` | `even` or `odd`: every second week. In 2026 these are the calendar's week numbers; from there it is counted on, also over New Year |
| `graceMin` | When it counts as late (30) |
| `timeoutMin` | When it is ended (20) |
| `output` or `outputs` | One of them is required. `output`: the report's path from the workspace's top, with `YYYY-MM` and `YYYY-MM-DD` for the day. `outputs`: a list of the files it writes |
| `allowedTools` | Everything a Claude job may use. Never empty for a Claude job. Give writing a path, `Edit(path/**)` |
| `capabilities` | Outside tools by a neutral name, also listed in the module's `requires.capabilities` |
| `ingestsExternalContent: true` | It reads text from outside. Then Bash and writing without a path are refused. `trustedFixedPrompt` lifts this check: don't set it on such a job |
| `trustedFixedPrompt: true` | Claude runs without any permission check, so `allowedTools` no longer limits it. Only for a fixed prompt that takes no outside text |
| `managedBy` | `jobs`, or this scheduler will not run it |
| `audience: maintainer` | Only for people who develop Dodd: in no list while it is off and `dodd.config.yaml` has no entry for it under `jobs`. It changes nothing else |
| `enabled` | Only the default. Your switch is `jobs.<name>.enabled` in `dodd.config.yaml` |

You can change `cron`, `timezone`, `category` and `group` of any job in [dodd.config.yaml](configuration.md) without touching its definition.

## Prompts and templating

| In `prompt.md` | Becomes |
| --- | --- |
| `{{config.<key>}}` | The module's setting |
| `{{workspace.root}}`, `{{workspace.identity.name}}`, `.email`, `.initials` | From the workspace |
| `{{capability.<name>}}` | The real tool's id |
| `{{date}}` | The day of the run |

A value that is missing fails the run before Claude starts. A prompt with such values is kept, filled in, in `.dodd/jobs/prompts/<job>.md`. Answers to questions that the job asked
are added to its next prompt. Write paths from the workspace's top, never from the job's folder.

## How a job runs

**Claude:** `claude -p` in the workspace with only the allowed tools (all of them with `trustedFixedPrompt`), and with the tool servers of your own Claude Code. A tool that was refused marks the
run **degraded**, even when it ended well. `DODD_CLAUDE_BIN` names another program.

**Node:** the script gets `DODD_WORKSPACE_ROOT`, `DODD_CORE_ROOT`, `DODD_JOB_NAME`, `DODD_JOB_DIR`, `DODD_MODULE` and `DODD_MODULE_CONFIG` (JSON). It must read `.env`
itself. Exit code 0 is success.

### What a job gets from the environment

A job of either kind gets the variables that Dodd was started with, except secrets that it does not name. A secret is known by its name (`..._TOKEN`, `..._KEY`, `..._PASSWORD`,
`..._WEBHOOK_URL`, `DATABASE_URL` and the like), by a login inside an address, or because another module declares it. Upper and lower case count the same.

These secrets come through:

- **What the module declares** in `requires.secrets` of its `dodd.module.yaml`.
- **What the module's files name.** A name in a script, a prompt or the job's settings counts as declared, so an older module works unchanged. So do the files that a pack
  shares between its modules, and a script outside the module that the job starts or loads, or that the module's settings name. Another module's folder counts only when this one uses it.
  A skill, agent or command that a prompt names brings the names in its own files. A README, a changelog and an `.env.example` of the pack don't count: they list the keys of all its modules.
- **What the job's program needs.** A Claude job gets `ANTHROPIC_*` and `CLAUDE_*` (with Amazon Bedrock or Microsoft Foundry on, that cloud's sign-in too), a Codex job `OPENAI_*` and `CODEX_*`, and both what their own settings name, such as
  `${SERVER_TOKEN}` in `.mcp.json`. A script gets the same for each program it calls (`claude`, `codex`, `npm`, `git`, `gh`), and for the usual packages of Anthropic, OpenAI,
  Google, AWS and Cloudflare, which read their key themselves.
- **What you list** under `jobs.<job>.secrets` in `dodd.config.yaml`: for the rare script that reads a name which stands nowhere in its module.

**A job misses a key after an update?** Look into the run's log: it says by name, never by value, what was kept back and where to add it. If Dodd could not read a place that can name a
secret, such as a damaged `dodd.config.yaml`, the job gets the other names too, and the log says so. The dashboard and the scheduler get what any installed module names: after you
installed a module that needs another key, close Dodd and start it again.

One job runs at a time (`.dodd/jobs/jobs.lock`). The lock of a process that is gone is free at once; one that still runs keeps it for an hour, or for its
`timeoutMin` and ten minutes when that is longer. At its time limit, the job and what it started are ended.

## The scheduler

### One scheduler per workspace

It holds a lease, `.dodd/run/scheduler.lease.json`. A second one, for example of a second dashboard, waits and takes over when the first is gone.
The CLI's `start` takes no lease: don't run it while Dodd runs.
`DODD_SCHEDULER=0` starts none. After the usual `dodd start`, `GET /api/health` shows under `roles.scheduler` a `state` such as `ready` (also while it waits), `refused` or `failed`, or `absent`
when there is none. A dashboard that runs the scheduler itself (`next dev`, `DODD_SUPERVISOR=0`, or after a failed start of the supervisor) says `owner`, `standby`, `disabled`, `refused` or `failed`.

### Missed and failed runs

- **Dodd was not running at the time:** the job runs once at the next start, however many times it was missed.
- **It failed:** it is not repeated while Dodd runs. The next start of Dodd tries it once more; after that it waits for its next time, or for **Run now**. A run that was refused because a value was missing started nothing and doesn't count: it is tried at each start. A job that takes longer than its interval can be tried again at more than one start. The brief names it from the first failure and says how many in a row.
- **The computer slept, or a time was lost when clocks went forward:** the job's last time is made up within a minute. A time that the day doesn't have, such as 02:30 when clocks go from 02:00 to 03:00, is not run.
- **The job was still running at its next time:** that time is left out.
- **Dodd was stopped during a run:** the run is `interrupted` and is not repeated. If Dodd was killed on macOS or Linux, the job works on until the next start ends it.
- **A new job** first runs at its next time, not at once.

### Switching a job on

It first runs at its next time. For now, use **Run now**. If you switch it on by editing `dodd.config.yaml`, a time that just passed can still run within a minute.

### Changing a schedule

If you change a job's `time`, `cron` or `timezone` by hand, the new schedule's last time can run at once (after the restart for `config.yaml`, within a minute for `dodd.config.yaml`), even if the job
already ran today. A change on System > Jobs doesn't.

### Run outcomes

| Outcome | Meaning | Again? |
| --- | --- | --- |
| `completed`, `running` | | |
| `failed` | Exit code, time limit or start error | Once more, at the next start |
| `interrupted` | Dodd ended before the job did | No |
| `refused` | Nothing was started: a value was missing, or another job held the lock | After a busy lock within a minute; after a missing value at the next start |
| `missed` | The jobs were paused at that time. A resume, or a schedule change on System > Jobs, also records it when the schedule's last time has no successful run of its own | No |
| `skipped` | An off week, or its time had passed before it was switched on | No |

### State and logs

In `.dodd/jobs/`: `run-state.db` (all runs, costs, next times), `logs/<job>/<runId>.log`, `scheduler.log`.
Run logs are never deleted by themselves.

### Schedules of other tools

System > Jobs also lists what Claude Code, Codex and T3 Code on this computer run on their own schedule. Dodd only reads their files; change those schedules in
their own app.

## CLI

In the folder `<core>/services/jobs`, with `DODD_HOME` set to the workspace (PowerShell: `$env:DODD_HOME = "<workspace>"`):

```sh
node --import tsx src/cli.ts list
node --import tsx src/cli.ts plan                  # what a start would do for each job, and why
node --import tsx src/cli.ts trigger <job> --dry   # shows the command and the prompt
node --import tsx src/cli.ts trigger <job>         # runs it; a Claude job costs tokens
node --import tsx src/cli.ts enable <job>          # or disable
node --import tsx src/cli.ts start                 # the scheduler without a dashboard; runs real jobs; not while Dodd runs
```

An agent starts a job with the tool `job_start` and reads its log with `job_log` ([tasks-and-mcp.md](tasks-and-mcp.md#jobs-missions-and-roadmaps)).

## Adding a job

1. Pick a module of yours or make one, outside the core. The smallest has three files, and the line `- ../my-jobs/modules` under `moduleRoots` in `dodd.config.yaml`:

   ```text
   my-jobs/modules/my/dodd.module.yaml         name: my
   my-jobs/modules/my/jobs/hello/config.yaml   name: hello, and the fields of the first example, with args: ["run.mjs"]
   my-jobs/modules/my/jobs/hello/run.mjs       the script
   ```

   With a pack lock it must be a [pack](modules-and-packs.md#write-your-own-pack).
2. For a Claude job: list its capabilities in the module, map them in `dodd.config.yaml`, name tools as `{{capability.<name>}}`, and set `enabled: false`.
3. In a core job use placeholders for everything personal.
4. Check the definition ([above](#configyaml)), then `trigger <job> --dry` ([CLI](#cli)).
5. Restart the dashboard. Press **Run now**, and read the output and the refused tools, not only the status.
6. Switch it on.

**Restart after:** a new, renamed or removed job, any change in its `config.yaml`, a changed `moduleRoots`. **No restart for:** `dodd.config.yaml` (read every
30 seconds) and `prompt.md` (read at each run).

**To check that a change left the jobs alone:** `node --import tsx src/cli.ts snapshot --out before.json` ([CLI](#cli)) before it, `node --import tsx src/cli.ts parity before.json` after it. They compare runner,
`managedBy`, on or off, cron, command and arguments, allowed tools and the prompt, not `timezone`, `runIsoWeeks`, `timeoutMin`, the start folder or the output paths.
