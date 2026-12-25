# Configuration

| File | Lives in | Controls |
| --- | --- | --- |
| `dodd.config.yaml` | workspace root | Identity, nav pages, which jobs run and when, pause, extra module roots, module values, capability map and optional launch strategy |
| `content.yaml` | workspace root, optional | How files under `content/` become Library items, capture templates, mission statuses, stale thresholds |
| `views.yaml` | `<core>/apps/control-plane/` | The Library's views |
| `.env` | workspace root, optional | Secrets for installed integration jobs |
| Environment variables | shell, `start.bat`, MCP registration | Where the workspace is, scheduler on or off, debugging |
| `.claude/settings.json` | workspace | Which Claude Code plugin marketplaces and plugins load |

## dodd.config.yaml

Schema: `packages/job-config/src/workspace-config.ts`. Every top-level key is
optional, and unknown top-level keys are an error. A missing file is treated as
empty.

```yaml
identity:
  name: Your Name          # greeting, prompts ({{workspace.identity.name}})
  initials: yn             # derived from the name when unset; the dashboard no longer shows it
  email: you@example.com   # {{workspace.identity.email}}

contentIndex:
  ownerPrivateFolders: [vault/drafts]   # content-relative folders excluded from content_search and content_read

display:
  pages: [tasks, inbox, inbound, roadmaps]    # which pages show under Work; unset = all
  acronyms: [crm, sdk]     # kept upper-case in generated labels

moduleRoots:               # folders of module folders, relative to the workspace
  - ../packages/my-pack/modules

launch:                     # optional installed module launch adapter
  strategy: my-pack

modules:
  github:
    config:
      owner: my-github-org # values for the fields in the module's dodd.module.yaml

capabilities:              # logical name -> the tool id your Claude Code exposes
  slack.read_channel: mcp__claude_ai_Slack__slack_read_channel

jobs:
  inbox-digest:
    enabled: true          # the only on/off switch for a job
  daily-briefing:
    enabled: false
    cron: "30 9 * * 1-5"   # schedule override, five fields
    timezone: Europe/London # the zone that schedule is read in
    category: Briefings    # the kind of work, the groups on System > Jobs (display.category)
    group: Morning         # the jobs it belongs with, shown in the open job (display.group, else its module)
    note: costs ~$3 a run  # why it is set this way here, shown on System > Jobs

scheduler:
  paused: false            # true: every scheduled fire is recorded as skipped

instance:
  name: work                    # which install this is
  kind: work                    # work | personal | shared

release:
  publishRepos: [acme/dodd-release]   # release-only repos that get a snapshot of each release
```

### Keys

**`identity`**: `name`, `initials`, `email`.
- The dashboard falls back to your OS user name when these are missing.
- A Claude prompt that uses `{{workspace.identity.*}}` with no value fails the
  run before Claude starts.

**`display.pages`**: which of the workspace's pages show under Work, as tabs and in the search box's
list of pages ([dashboard.md](dashboard.md), "Layout"). Their order is fixed: Tasks, Missions, Roadmaps,
Inbox, Inbound. On a phone, leaving out `tasks` also takes Task settings out of More.
- Ids: `tasks`, `inbox`, `inbound` and `roadmaps` (under Work). Tasks always leads Work, followed by Missions, when listed.
- `library` and `sessions` are accepted but change nothing: they are the
  destinations Knowledge and Activity, which are always shown.
- The destinations Overview, Review, Projects, Work, Knowledge, Activity and System, and
  Missions under Work, are always there and are not listed here. The ids `overview`, `pulse`,
  `status`, `today`, `missions`, `projects`, `system` and `investigations` are still accepted in an older
  config and ignored.
- The number keys 1-7 select the destinations; this list doesn't change them.
- An unknown id shows a warning banner. An empty list shows every page.
- A page left out is only hidden: its URL still works.

**`display.acronyms`**: words kept upper-case when labels are generated from
names. These add to a built-in list (`ci`, `sla`, `rca`, `ui`, `api`, `qa`,
`dsl`, `sso`, `etl`).

**`jobs.<name>.enabled`**: `true` or `false`.
- When unset, the job uses the `enabled` default in its definition.
- The System > Jobs switch and `jobs enable|disable` write this key.
- Switching a job on through System or `jobs enable` records the fire that just
  passed as skipped, so the first run is the next scheduled one. A hand edit
  does not do this, and the passed fire can run within 15 minutes. See
  [jobs.md](jobs.md), "Switching a job on".

**`jobs.<name>.note`**: why the job is set as it is on this install, usually why
it is switched off ("costs ~$3 a run; inbound-fetch replaces it"), at most 300
characters. System > Jobs finds it with the search and edits it in the open job.

**`jobs.<name>.secrets`**: names of environment variables that hold a secret and that this
job needs, although nothing in its module names them (`[MY_API_TOKEN]`). Names only, never
values. Usually not needed; the run's log says which names were kept back ([jobs.md](jobs.md#what-a-job-gets-from-the-environment)).

**`jobs.<name>.category`**: replaces the definition's `display.category`, the
kind of work the job does (the groups inside a source on System > Jobs). Read on every
request.

**`jobs.<name>.group`**: replaces the job's group, which the open job on
System > Jobs shows: the definition's `display.group`, else its
module ([jobs.md](jobs.md), "display"). At most 40 characters. Read on every
request.

**`jobs.<name>.cron`**: a schedule override, replacing the definition's
`frequency`/`time`/`cron`.
- Five fields, validated by both cron libraries the scheduler uses.
- **Always write `timezone` with it** (below): the time you mean plus the name of its zone. Never convert
  the time yourself. A `cron` without `timezone` is read in the definition's zone, which is UTC for
  every job the core ships.
- The "Change" schedule editor on System > Jobs writes both, and "Use the default" removes both.
- The running scheduler picks it up within 30 seconds.
- A change on the dashboard never starts a run: if the new schedule makes a past fire look
  missed, that fire is recorded as skipped. An edit in the file, of `cron` or `timezone`, does not do
  this: if the new time has already passed that day, the job can still run for it.

**`jobs.<name>.timezone`**: the zone the job's schedule is read in, as an IANA name
(`Europe/London`, `Asia/Tokyo`), instead of the definition's.
- It works without `cron` too: the definition's schedule then runs at that hour in this zone.
- The job's own date (`{{date}}`, the date in its report's path) follows it.
- Clock changes are handled by the zone: 09:00 stays 09:00 in summer and in winter. A job set inside the hour that
  is skipped in spring does not run that day; one inside the hour that comes twice in autumn can run twice.
- A name that doesn't exist takes the job off the schedule, and its row says why. An offset such as `UTC+4` is not
  a name: write the place, `Asia/Dubai`.

**`scheduler.paused`**: `true` stops every scheduled fire.
- Each skipped fire is recorded with the reason.
- **Run now** still works.
- Resuming does not run what the pause skipped.

**`moduleRoots`**: extra folders to scan for modules, relative to the workspace.
- The core's own `modules/` is always scanned.
- A change needs a dashboard restart.

**`launch.strategy`**: opts this workspace into a versioned module launch adapter.
- The named module must declare `launchAdapter.version: 1` and a Node `entry` inside
  its module directory. For a pack module, the pack host must also allow the pack
  to load. When it holds the pack, the launcher reports the reason and exits.
- The shared action entry point passes the workspace, core and port explicitly to
  the adapter for `start`, `stop`, `open` and `check`. An adapter refuses a verb it does
  not know with a non-zero exit.
- **`dodd start`** prints `Starting Dodd` before it reads the config (not with `--plan` or
  `--json`). It runs the adapter's `check` first and runs `start` only after `ready`. A
  refusal prints the state word (`busy`, `receipt-missing`, `receipt-stale`, `config-error`,
  or `ready` when `check` said it and then failed) on stdout, and the reason and the adapter's
  own error text on stderr, with secrets and local paths masked. For a missing or old build it
  also prints the command that helps, and does not mask that command itself: the module's `buildEntry`, or without one the adapter's
  `check`, which should say how to build. A `check` that leaves a process holding stderr makes
  `start` wait 15 seconds.
- **Optional file `launch-adapter.json`**, beside the adapter's entry:
  `{"schema":"dodd.launch-adapter/1","checksOnStart":true}`. `dodd start` then runs the
  adapter once, without the separate `check`. Core reads it only when the pack is a
  contract pack, `dodd.packs.lock.json` pins it, and the pinned identity covers both this
  file and the entry: list them, and every file the launcher loads, in a contribution's
  `files`. Without that, with a link in its place, or with anything else in it, the
  separate check stays. Declare it only when `start` makes every check `check` makes
  before it starts anything: on a refusal it prints the same state word alone on a stdout
  line and the reason on stderr, exits with the code `check` would, and leaves no process
  or port behind. Core passes that `start`'s output through as it is, without masking, and
  sets it no time limit: the launcher keeps secrets out of it and limits the time of its own
  checks. Other keys in the file are ignored. `check` and `prepare` are unchanged. Older cores
  ignore the file.
- **Optional verb `status`**, for `dodd status`: print one JSON object on stdout within ten
  seconds and exit 0, without changing anything:
  `{"schema":"dodd.adapter-status/1","components":[{"name":"tunnel","state":"running","pid":1234,"port":null,"uptimeMs":60000,"detail":null}]}`.
  `name` and `state` are lower-case words; `running` and `ready` are healthy, `off` means
  switched off. Report the adapter's own parts only, with no secrets, tokens or public names.
  A part with a `pid` also needs `uptimeMs`: without it, or when the process with that number is
  younger than that, it does not read as running. `--port` is the port Dodd runs on. A check
  that hangs or crashes is listed as `adapter unknown`, so the health line is not "ok"; an
  adapter without the verb must refuse it the way it refuses any verb it does not know, and
  that refusal has to name the verb or say "unknown action". Under
  `dodd start --background` the adapter's `start` is run again after a crash
  ([setup.md](setup.md), "After a crash"), so the adapter must not restart itself.
- Both System > Versions and updates and `dodd update` use the configured adapter. If its check
  reports a missing or stale receipt after an upgrade, the updater waits for its
  optional `buildEntry` before starting the dashboard. It passes that Node
  script `--ws`, `--core` and `--port`. The build entry must stay inside the module.
  A restart without an upgrade requires an existing, valid build.
- Staging copies remove this key and refuse production launch adapters. An invalid
  module or path is a preflight error.

**`modules.<name>.config`**: values for the fields the module's
`dodd.module.yaml` declares.
- They overlay the manifest defaults.
- Node jobs receive the result as `DODD_MODULE_CONFIG`.
- Prompts read values as `{{config.<key>}}`.
- `required` fields are enforced only when a Claude prompt uses them.

**`capabilities`**: maps a logical capability (for example `slack.read_channel`)
to the tool id this machine's Claude Code exposes.
- A Claude job whose declared capability is not mapped fails before it starts.
- Find the tool ids with `/mcp` in a Claude Code session, or look at a past
  session's tool calls.

**`instance`** (core 0.2.0 and later): which install this is, when one person runs
more than one (a work and a personal PC, say).
- `name`: a short id, lower-case letters, digits and `-` (for example `work`). The dashboard shows it at the foot of the menu.
- `kind`:
  - `work`: the install holds org material;
  - `personal`;
  - `shared`: an install others use.
- `release` and `upgrade` print it, so a log says which PC it came from.
- Core proposal issues from Review: on a `work` install a flagged one is refused,
  other installs need a confirmation, and they leave out workspace paths on a `work` install.
- Set it only after the core is at 0.2.0 or later: on an older core, an unknown
  key makes the whole file invalid and turns every Claude job off.

**`release.publishRepos`** (core 0.32.0 and later): the release-only repos this
install publishes each core release to, as `owner/name` (same host and protocol as
the core's `origin`). Only the install that cuts releases sets it.
- `release.mjs --finish` runs `publish-release.mjs` for each one after the tag;
  `publish-release.mjs <version>` runs it by hand. A failure is reported at the end
  and never undoes the tag.
- The flag `--repo <owner/name|url|path>` (repeatable) and the env var
  `DODD_RELEASE_PUBLISH_REPOS` (`;` or `,` separated) override it for one run.
- See [shipping.md](shipping.md), "Publishing to a release repo".
- Set it only after the core is at 0.32.0 or later: on an older core, an unknown key
  makes the whole file invalid and turns every Claude job off.

**`advisor.models`**: optional overrides for the model catalog in
`packages/core-lib/src/models.json` (`harnesses.<name>.models` prepends
`{ match, family, vendor, tier, pool, scarce?, effortTiers? }` entries;
`harnesses.<name>.targets` overrides per-archetype `{ label, model?, family?, effort }`).
Add new models here without editing core code; `doctor.mjs` warns when an
active or recent model is unknown to the catalog.
`authorVendors.<vendor>` adds aliases (regular expressions) that count as written by that
vendor in a review prompt ("written by nebula-bot"). A `match` pattern or alias that is not a
valid regular expression is skipped, never fails the file, and `doctor.mjs` names it in the
"model catalog" row.

### How it is read and written

- The file is cached by modification time and size. Edits apply without a restart,
  except for `moduleRoots`.
- The dashboard edits the file in place, with comments and layout kept, and
  writes it atomically (temp file, then rename). It refuses to write a file it
  cannot parse.

**Fail closed.** If the file exists but does not parse or validate (an unknown
key, for example `job:` for `jobs:`):

- every Claude job is treated as off;
- node jobs keep their definition defaults;
- cron and time zone overrides and `scheduler.paused` are ignored;
- System > Jobs shows the error.

A dashboard *started* while the file is broken also cannot read `moduleRoots`, so
pack modules are not loaded until you fix the file and restart.

The retired `org:` key is rejected with a message saying where its values went
(`modules.github.config.owner`, `modules.teamcity-ci.config`). The core no longer
ships TeamCity support, so the message adds that the `teamcity-ci` values are ignored.
A `modules.teamcity-ci` block still loads; nothing reads it. The same holds for
`modules.exchange`, `jobs.ci-sync` and `jobs.exchange-fetch`. `doctor.mjs` lists whichever
of these four is present on one `ignored settings` line (Config section, an info note,
not an error) saying they can be deleted.

The retired `metaMission` key (removed in 0.5.0) is rejected: delete it
([shipping.md](shipping.md), "Workspaces from before 0.60").

## content.yaml

Optional. Without it the dashboard uses the built-in model in
`packages/core-lib/src/content-model-defaults.mjs`. To start from the defaults:

```bash
cd <core>/apps/control-plane
node --conditions=react-server --import tsx scripts/dump-content-model.ts > <workspace>/content.yaml
```

The file **replaces** the defaults as a whole. It needs all four keys:

**`classify`**: ordered rules, and the first match wins.
- Paths are relative to `content/` (`missions/...`, `inbox/...`). Module job
  prompts appear as `modules/<module>/jobs/<job>/prompt.md`, and a pack's as
  `packs/<pack>/modules/...`.
- Pattern segments:
  - a literal;
  - `*`, one segment;
  - `{name}`, one segment, kept as a field;
  - `**`, zero or more segments.
- A rule has `match`, plus `kind` (with optional fixed `fields`) or `skip: true`.

**`kinds`**: `id`, `label`, optional `dot` (reuse another kind's colour), optional
`capture`.
- `capture` is what is written when a note of the Inbox becomes an item of this kind (also
  `POST /api/items/create`): `folder`, `file`, `frontmatter`, `destination` (hint text), and
  optional `dated`, `domains`, `extraDirs`, `body`.
- Placeholders: `{slug}`, `{slugFile}`, `{domain}`, `{today}`.

**`statuses`**: mission statuses, in picker order. Default: `active`, `draft`,
`on-hold`, `complete`.

**`stale`**: rules that say after how many days an item counts as stale, each
`{kind, status?, days}`. No dashboard page uses them. Only
`GET /api/items?view=stale` answers by them. Defaults:
- active missions, 14 days;
- draft missions, 30 days;
- inbox items, 7 days.

The scanned folders are fixed: `missions`, `roadmaps`, `vault`, `inbox`, `tasks`,
`projects`, `ops-runs`, plus module job prompts. `content.yaml` cannot add folders.

If the file is invalid, the dashboard uses the defaults and shows the error.
Scheduled jobs are not affected.

Bare Node callers can import `DEFAULT_CONTENT_MODEL` and the ordered
`WORKSPACE_CONTENT_DIRS` from `@dodd/core-lib/content-model-defaults`.
`@dodd/core-lib/content-model` exports `readContentModel(file, present)`,
`matchPattern`, `classifyPath` and `captureSpecFor`, with TypeScript declarations
and no dashboard dependency. Pass the model explicitly to the classification
and capture helpers. The dashboard retains its file-stamp cache and client-view
configuration around the shared reader.

## views.yaml

Lives in the core (`apps/control-plane/views.yaml`), so a change applies to
every workspace on that checkout. Each entry:

```yaml
- id: reading                # /library?view=reading
  name: Reading
  description: Unread reports
  group: Needs action        # not drawn
  rail: true                 # not drawn
  hideEmpty: true            # optional; not drawn
  preset: today              # optional: today | activity | stale
  filter:                    # optional; keys combine with AND
    kind: report             # or kindIn: [mission, decision]
    status: active           # or statusIn: [...]
    reviewed: false
    job: daily-briefing
    tag: kafka
    under: vault             # only items under this content folder
```

The dashboard's menu does not list views. An old `/library?view=<id>` address becomes the
Library's filters where they can show the same ([library.md](dashboard/library.md), "Old addresses"). A view
they can't show (`preset: today` or `stale`, `under`, more than one status) shows everything and says
so, and `?view=inbox` opens the Inbox. `GET /api/items?view=<id>` applies any view. `group`, `rail` and `hideEmpty` are still
returned by `GET /api/views`; no page draws them.

## Environment variables

Where a variable is read decides where you set it:

- **Dashboard**: the shell or `start.bat` that starts the dashboard.
- **MCP**: the `-e` flags of `claude mcp add`.
- **`.env`**: read by installed Inbound and notification pack jobs. A
  variable already in the environment wins.

Nothing else loads `.env`: not the dashboard, not the scheduler, not Claude jobs,
not the MCP server.

### What a started program gets

A program that Dodd starts gets the environment without the secrets that are not its own:

| Program | Secrets it gets |
| --- | --- |
| dashboard, scheduler, updater | what an installed module names, what `dodd.config.yaml` lists, what a feed or trigger in `.dodd/machine.yaml` uses, and the names of the agent programs, git, gh and pnpm |
| MCP server | what a pack with tools declares; git's and gh's |
| a job | [its own](jobs.md#what-a-job-gets-from-the-environment) |
| a pack's service or dashboard extension | what its module names |
| git, gh, pnpm | their sign-in, and what their settings name: `.gitconfig` with its included files, the repository's own settings, hooks, `.npmrc` |
| file manager, PowerShell, `ps` and the like | none |

Dodd looks for these names in the module folders that it loads, links included, and in each
program's own settings files. If one of these places can't be read or understood, or a pack
holds more than 5000 files, Dodd can't know what is missing: then it hands the other names on
too, and a line in the log says why. What a module declares in `requires.secrets` always counts.

Names of Dodd's own (`DODD_SERVICE_...`, `DODD_MCP_...` and the like) never go to a job, a module
or a pack's tool, also when they are declared or listed.

The role's log in `.dodd/logs` names what was kept back, and so does the window when git, gh
or a script of Dodd fails. A command you type yourself
(`dodd <pack command>`, a wrapped status line) runs in the environment of your shell.
In the core, programs start through `packages/core-lib/src/child-process.mjs`;
`ops/scripts/child-process.selftest.mjs` fails for a file that starts them another way.

Only the `DODD_*` names configure Dodd. Update old launchers, harness registrations
and job scripts that use `JARVIS_*`. Node jobs receive Dodd metadata under the
`DODD_*` names only.

Automatic discovery uses `dodd.config.yaml`, `.dodd/` and `dodd.module.yaml`.
Migrate pre-rename files before starting the dashboard or writing state.
See [Workspaces from before 0.60](shipping.md#workspaces-from-before-060).

### Where things are

| Variable | Read by | Default | Effect |
| --- | --- | --- | --- |
| `DODD_HOME` | dashboard, scheduler, MCP, scripts, plugin hooks | the core checkout (hooks: the nearest workspace above the session's folder) | The workspace folder. Set it by `start.bat` and in the MCP registration; for the plugin hooks in other repositories, in `~/.claude/settings.json` `env`. In `.env` it has no effect. |
| `CLAUDE_CONFIG_DIR` | dashboard (Sessions) | `~/.claude` | Where Claude Code keeps `projects/` transcripts. More config dirs (one per profile) go in `agentHomes.claude.extraHomes` of the private `.dodd/machine.yaml` ([sessions.md](dashboard/sessions.md)); System > Providers adds and names them ([providers.md](dashboard/providers.md)). |
| `CODEX_HOME` | dashboard (Sessions) | `~/.codex` | Where Codex keeps `sessions/` and `session_index.jsonl`. More homes: `agentHomes.codex.extraHomes` in `.dodd/machine.yaml`. |
| `DODD_SESSION_SOURCE=workspace` | dashboard (Sessions) | unset | Use the fixture session roots under `<workspace>/.dodd/provider-homes/`. Staging copies, shared workspaces and workspaces with an invalid configuration use these roots automatically. |
| `DODD_CLAUDE_BIN` | scheduler | `claude` on PATH | The Claude CLI that Claude jobs run. |
| `DODD_DIST_DIR` | dashboard | `.next` (stock non-default port: `.next-port-<port>`) | Next.js build folder. An explicit value overrides stock per-port isolation. |
| `DODD_DASHBOARD_PORT` | stock CLI, launcher, updater restart | `38472` | Selected stock dashboard port. `--port <number>` overrides it; valid values are decimal integers from 1 to 65535. Carried through stop, supervisor, direct Next, open and restart. Any other port than `38472` also sets `DODD_MCP_PORT` to the port plus 2 when it is unset (or keeps an explicit one), bound to that port with `DODD_MCP_PORT_FOR`, so a second install runs its own MCP server and ignores another install's ([setup.md](setup.md#5-start-the-dashboard)). Shell environment only; no saved workspace preference. Adapter ports retain their explicit contracts and defaults. |

### Behaviour

| Variable | Read by | Default | Effect |
| --- | --- | --- | --- |
| `DODD_SCHEDULER` | dashboard, launcher | on | `0` starts the dashboard without the scheduler (it never takes the scheduler lease) and the launcher without a scheduler role. Otherwise the scheduler dispatches only while it holds the workspace's lease ([jobs.md](jobs.md), "One scheduler per workspace"). |
| `DODD_SUPERVISOR` | launcher (`start.bat`, `start.sh`) | on | `0` starts the dashboard directly, with the scheduler inside it, instead of as supervised `web` and `scheduler` roles ([architecture.md](architecture.md), "The service supervisor"). The launcher also falls back to the direct start when `DODD_HOME` is not set, when another supervisor runs the workspace or the supervisor fails to start, or when web is not ready within five minutes. A workspace with a `launch.strategy` adapter is started by its module instead. |
| `DODD_WIDGET` | dashboard | on (Windows) | `0` stops the dashboard from starting the health widget when it boots ([widget.md](widget.md)). |
| `DODD_TRUSTED_HOSTS` | dashboard | empty | Comma-separated hostnames, besides loopback, that the dashboard answers to (pages, reads and writes): a local name such as `dash.dodd` that a hosts-file entry points at this machine, or the name a gateway forwards. Names only, matched exactly and case-insensitively, with no port and no wildcards; the port in a request's Host header is ignored. The Host and Origin checks stay on. Read when the dashboard starts, so restart it after a change. |
| `DODD_FS_ROOTS` | dashboard | empty | Extra folders, separated by `;` on Windows and `:` elsewhere, that the path picker (`POST /api/fs`) may list, besides the workspace, the org folder, the core and the git repositories beside the org folder. Any other folder answers 403, as does a path reached only through a link from outside these folders. A network or device path (`\\server\share`, `\\?\`) is never accepted: an entry like that here is ignored, and it is not asked about. |
| `DODD_CSP` | dashboard | `report-only` | The page Content-Security-Policy: `enforce` (the browser blocks what the policy refuses), `report-only` (violations are only logged in the browser console) or `off`. Read per request. |
| `DODD_CSP_EXTRA` | dashboard | empty | Extra script sources for the CSP, space or comma separated origins (for example a mod that loads a remote script). `'unsafe-inline'` and `'unsafe-eval'` are ignored. |
| `DODD_NO_BROWSER` | `dodd.mjs open`, `lessons.mjs approve` | off | `1` prints the dashboard URL instead of opening it: no browser, no port probe, and no dashboard start, a pack's launch adapter included. `ci-local.mjs`, `ci-parallel-selftests.mjs` and the self-tests that reach the opener set it, so a test run never opens a tab or starts a dashboard. Agent shells do not set it; the lessons tool guard blocks an agent that runs `lessons.mjs approve` without `--print` or `dodd.mjs open` without `--plan`, and names the option. |
| `DODD_SELFTEST_TIMEOUT_MS` | the `ops/scripts/ci-parallel-*.mjs` runners, the dashboard's `run-by-name.mjs` | `900000` (15 min) | Time limit for each suite a parallel runner starts. A suite still running at the limit has its process tree killed and fails, named in the output, even if it printed "passed". The slowest suite takes about 260 s on a loaded PC. |
| `DODD_SELFTEST_CONCURRENCY` | the `ops/scripts/ci-parallel-*.mjs` runners, the dashboard's `run-by-name.mjs` | the CPU count, at least 4, at most 6 (8 for the packages, dashboard and `ci-parallel-selftests.mjs` runners) | How many suites a parallel runner runs at once. Lower it on a busy PC when a local `release.mjs --prepare` or `ci-local.mjs` replay is starved. |
| other `DODD_*` and `JARVIS_*` variables | the `ops/scripts/ci-parallel-*.mjs` runners, `run-scripts.mjs` | dropped | A suite never sees the switches of the session that starts it (`DODD_LESSONS_TOOL=0`, say), so they cannot change its result. Only the variables that steer self-tests are passed on (`selftestEnv`, `packages/core-lib/src/test-env.mjs`). |
| `DODD_PACK_ROUTES_DEV` | `apps/control-plane/scripts/pack-routes.selftest.mjs` | off | `1` always serves the pack routes with `next dev`. Otherwise the test reuses the production build in `.next` only when it is newer than every tracked file (CI builds first), and falls back to `next dev` when it is not. |
| `DODD_ALLOW_REMOTE_WRITES` | dashboard | off | `1` turns off both API write checks (Host and Origin). Reads still need a trusted Host. Only for a deliberate LAN setup. |
| `DODD_GH_OWNER` | dashboard | `modules.github.config.owner` | GitHub owner for the Inbound searches. |
| `DODD_GH_ACCOUNTS` | every `gh` call Dodd makes (proposals, `release.mjs`, `doctor.mjs`, `upstream-watch`) | none | For a machine signed in to `gh` with more than one account: `owner=account` pairs, separated by spaces or commas (`dodd-zone=me-personal`). A call whose `--repo`, `-R` or `repos/<owner>/` names a mapped owner runs with that account's token (`gh auth token --user`); every other call runs as `gh`'s active account. An explicit `GH_TOKEN` wins. Set it once per user (Windows: `setx DODD_GH_ACCOUNTS "..."`), then restart the dashboard and Claude sessions. The Inbound GitHub tab is not routed: it searches as the active account. A lookup that finds no token falls back to the active account; the Proposals account (`modules.dodd-improve.config.ghUser`) does not. |
| `DODD_ACTOR` | MCP, `@dodd/tasks` | `claude` in MCP, else `dashboard` | Name recorded on activity and on agent comments. |
| `DODD_DASHBOARD_URL` | MCP (`dodd_brief`) | `http://127.0.0.1:38472` | Where the brief is fetched. Without a dashboard the brief is built from files. |
| `DODD_MCP_BRIDGE` | dashboard | off | `1` starts one optional authenticated external MCP bridge. Only the prod dashboard on `38472` supervises it. |
| `DODD_MCP_BRIDGE_PORT` | dashboard / bridge | `38475` | Loopback listener port. The bridge reserves `38472`, `38473` and the built-in MCP port (`38474` when `DODD_MCP_PORT` is unset, empty or whitespace). |
| `DODD_MCP_BRIDGE_URL` | bridge | none | Fixed HTTPS Streamable HTTP MCP endpoint. No URL credentials, fragments or redirects. |
| `DODD_MCP_BRIDGE_TOKEN` | bridge | none | Local bearer token for native clients; required on `/mcp` and `/health`. Never put it in tracked config. |
| `DODD_MCP_BRIDGE_HEADERS` | bridge | none | JSON object of upstream authentication headers, such as `Authorization` and service-auth headers. Supplied by a local secret source; client authentication is never forwarded. |
| `DODD_MCP_BRIDGE_PARENT_PID` | bridge launcher, internal | dashboard PID | Bridge stops when this parent disappears. Set by dashboard supervision. |
| `DODD_FRAMEWORK_PLUGINS_DIR` | dashboard, `/api/pulse` only | none | Counts plugins excluding volume metadata. An unreadable skills folder logs a warning and contributes no skills. No page shows it today. |
| `DODD_LESSONS` | `dodd` plugin hooks | on | `0` stops the hooks from injecting lessons ([lessons.md](lessons.md)). Set it in `~/.claude/settings.json` `env` or the shell. |
| `DODD_LESSONS_TOOL` | `dodd` plugin hooks | on | `0` turns off only the tool-call part (one Node start per Bash or MCP call). |
| `DODD_LESSONS_STOP` | `dodd` plugin hooks | on | `0` turns off the end-of-session reminder to log a substantial session. The scheduler sets it for Claude jobs. |
| `DODD_LESSONS_SELFCHECK` | `dodd` plugin hooks | off | `1` adds one self-check at Stop when the last message claims done, fixed, verified or safe. |
| `DODD_MODEL_ADVICE` | `dodd` plugin hooks | on | `0` turns off the model advisor, which suggests a better-fitting model or effort on a clear mismatch ([lessons.md](lessons.md), "The model advisor"). The scheduler sets it for Claude jobs. |
| `DODD_GIT_GUARD` | `dodd` plugin hooks | on | `0` turns off the git guard, which denies mutating git commands in protected checkouts and base clones ([lessons.md](lessons.md), "The git guard"). |
| `DODD_PROTECTED_PATHS` | `dodd` plugin hooks | empty | Extra checkouts the git guard protects, separated by semicolons. |
| `DODD_OUTWARD_GUARD` | `dodd` plugin hooks | on | `0` turns off the git guard's outward-text check, which blocks a PR, issue, release or commit message to Dodd-Zone/dodd that carries a local path, this machine's name or an org term ([lessons.md](lessons.md), "The git guard"). |
| `DODD_OUTWARD_REPOS` | `dodd` plugin hooks | empty | Extra `owner/name` repos (`;`-separated) whose outward text the git guard scans. |
| `LEAK_SCAN_IDENTITY` | `leak-scan.mjs --text`, release.mjs, the git guard | on (off in CI) | `0` drops the rules for this machine's home folder, account name in a path and host name from the text scan. |

### Debugging

| Variable | Read by | Default | Effect |
| --- | --- | --- | --- |
| `DODD_PERF` | dashboard | off | `1` logs `[perf] <label> <ms>` for data loads. |
| `LOG_LEVEL` | dashboard | `info` | `debug`, `info`, `warn`, `error`. |

### Secrets and job settings in `.env`

| Variable | Read by | Default | Effect |
| --- | --- | --- | --- |
| `JIRA_EMAIL`, `JIRA_API_TOKEN` | `jira-inbound-fetch` | none | The Jira fetcher. |
| `SLACK_USER_TOKEN` | `slack-inbound-fetch` | none | The Slack fetcher. It needs a user token (`xoxp-`) with `search:read`. |
| `CALENDAR_ICS_URL` | `calendar-inbound-fetch` | none | The Calendar fetcher (the private iCal address). |
| `SLACK_BOT_TOKEN` + `SLACK_NOTIFY_CHANNEL`, `NOTIFY_WEBHOOK_URL`, `NOTIFY_TIMEZONE_OFFSET` | the notifications pack's `inbox-digest` | none | Keys of the notifications pack, which is not part of the core. Its own `.env.example` documents them. |
| `DASHBOARD_PUBLIC_URL` | the health widget, the notifications pack's `inbox-digest` | `http://localhost:38472` | Base for links in the digest, and the address the health widget opens its pages on (a local name such as `http://dash.dodd`, or a public domain). The widget reads it from the environment, else from the workspace `.env`. |

### Set for node jobs by the scheduler

`task-pr-drift` additionally reads `DODD_PR_DRIFT_LOOKUP_TIMEOUT_MS`: an optional
individual lookup timeout of 1–10000 milliseconds, default 10000. It only shortens
the timeout; the job's total lookup budget remains four minutes. Missing or
invalid values use the default. See [tasks-and-mcp.md](tasks-and-mcp.md), "Code
work fields and PR drift".

| Variable | Value |
| --- | --- |
| `DODD_WORKSPACE_ROOT` | The workspace folder. |
| `DODD_JOB_NAME`, `DODD_MODULE` | The job and its module. |
| `DODD_JOB_DIR` | The job's definition folder. |
| `DODD_JOB_DIRS` | Every discovered job folder. |
| `DODD_MODULE_CONFIG` | The module's effective config, as JSON. |

### Leak scan

| Variable | Read by | Default | Effect |
| --- | --- | --- | --- |
| `LEAK_SCAN_DENYLIST`, `LEAK_SCAN_DENYLIST_FILE`, `LEAK_SCAN_SHOW` | `ops/scripts/leak-scan.mjs`; `council-scan.mjs` reads `LEAK_SCAN_DENYLIST_FILE` only | none | Org terms that must not appear in the core, and whether to print matches. |
| `LEAK_SCAN_DENYLIST_MIN_TERMS` | `council-scan.mjs`, `council-status.mjs` | none | The number of words the file in `LEAK_SCAN_DENYLIST_FILE` must at least have. A council PASS needs both ([shipping.md](shipping.md), "Content check before a PASS"). |

### Variables that do nothing

`PORT` and `HOST` do not select the stock launch address: the launcher passes an
explicit loopback host and selected port to Next and sets `PORT` consistently for
dashboard instrumentation. Use stock `--port` or `DODD_DASHBOARD_PORT` as in
[setup.md](setup.md). Raw `pnpm dev`/`start` scripts still default to 38472.
`NOTIFY_TIME` is not read. The digest belongs to the notifications pack, and its
time is that pack's `inbox-digest` schedule.

## .claude/settings.json (workspace)

It tells Claude Code which plugin marketplaces exist and which plugins are on.

- A marketplace path must be absolute.
- The core's marketplace is `<core>/.claude-plugin/marketplace.json` and serves
  `plugins/dodd`.
- A pack adds its own marketplace and plugin the same way.

Machine-local overrides go in `.claude/settings.local.json`, which is not
committed.

### Agent settings for Dodd Improve

A workspace may select the agent harness and its invocation settings for `dodd-improve-weekly`:

```yaml
jobs:
  dodd-improve-weekly:
    enabled: true
    agent:
      harness: claude-code # or codex
      model: default
      reasoningEffort: medium
      promptFile: prompts/dodd-improve-weekly.md
```

The agent settings apply to Dodd Improve. Omit model and reasoningEffort to use the harness defaults. The optional promptFile is relative to the workspace. A custom prompt must produce the Dodd Improve report with its frontmatter and candidate blocks. Codex returns the report to Dodd for validation and saving. Claude Code writes it using its scoped permission. Install and sign in to the selected CLI on the scheduler machine.
