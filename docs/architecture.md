# Architecture

Optional project knowledge lives in `packages/project-context`: stable task
project identities plus explicit source ownership, bounded retrieval and
provenance, plus deliberate proposal/review/apply updates with recoverable history.
MCP and the HTTP API use this shared service. See
[project-context.md](project-context.md) for the optional workspace configuration
and its limits. The service does not start agents or scheduled work.

## Three folders

| Folder | Holds | Changes when |
| --- | --- | --- |
| Core (this repository) | All code: dashboard, scheduler, MCP server, core modules, the `dodd` plugin, the workspace template. No personal or org data. | You update Dodd. |
| Workspace (`DODD_HOME`) | `content/` (your markdown), `dodd.config.yaml`, `content.yaml`, `.env`, `.dodd/` (machine state), `CLAUDE.md`, `.claude/settings.json`. | Every day. |
| Pack (optional) | Org-specific modules (jobs, dashboard sources), a Claude Code plugin (skills, agents) and a `CLAUDE.fragment.md`. | Your org's needs change. |

The workspace points at the other two:

- `start.bat` holds the path to the core;
- `dodd.config.yaml` lists pack module folders in `moduleRoots`;
- `CLAUDE.md` imports the core's and pack's instructions with `@` lines;
- `.claude/settings.json` registers their plugin marketplaces.

Those load only in a session whose folder is the workspace. Attach
([attach.md](attach.md)) gives sessions in other folders a short everywhere text,
the workspace's optional `CLAUDE.attach.md`, its plugins and its skills, through
the harness's user-level home.

## Core layout

```
apps/control-plane/      Next.js 15 dashboard; the scheduler boots inside it
services/jobs/           scheduler engine: discovery, planning, catch-up, runners, CLI
services/mcp/            Dodd MCP server (shared Streamable HTTP daemon + stdio fallback)
packages/core-lib/       workspace resolver, atomic writes, shared helpers
packages/job-config/     job definition and dodd.config.yaml schemas, module discovery
packages/run-state/      SQLite run history (better-sqlite3 + drizzle)
packages/claude-runner/  builds and runs `claude -p` for Claude jobs
packages/tasks/          tasks, brain dump, comments, decisions, activity, session tracking
packages/view-kit/       the plain script and stylesheet inlined into sandboxed project reports and apps (no build step)
packages/ui/             component library foundation: design tokens, a vendored Tabler icon subset, the status glyphs and the action components, shared by the dashboard (React) and the View Kit (plain HTML); TS source, committed generated files (packages/ui/README.md)
packages/roadmaps/       dynamic roadmaps (content/roadmaps/) joined with tasks, presence, and decisions
packages/lessons/        lessons, the lesson queue, session-log checks, knowledge health, sources (plain ESM; docs/lessons.md)
packages/activation/     owner-approved workspace skills, checks and project app code (docs/activation.md)
packages/content-index/  full-text index over workspace content
packages/project-context/ scoped project knowledge reads and updates (docs/project-context.md)
modules/                 core modules: dodd-improve, updates
plugins/dodd/          Claude Code plugin: dodd:* skills, the dodd:admin agent, the lesson hooks and the git guard (hooks/)
.claude-plugin/          marketplace that serves plugins/dodd
templates/workspace/     a new workspace's starting files
ops/scripts/             ensure-native, leak-scan, upstream-watch, one-off migrations
docs/                    this documentation
```

A production dashboard build is **relocatable**: a `.next` built in one folder runs
from another (a release artifact, a moved core). Webpack would otherwise bake each
`import.meta.url` in server code into the build as the build folder's path, and
`ROOT`, `DASHBOARD_DIR` and the core-file lookups built on them would read the
build folder. `apps/control-plane/runtime-import-meta.mjs` (production server
builds only; `next dev` is unchanged) makes each one resolve at run time from the
folder the server runs in. `ops/scripts/relocated-build-smoke.mjs` proves it in CI:
no build-folder `file://` URL in `.next/server`, and the build served from a moved
copy reports its own build id and version.

## Processes

**The dashboard** (`apps/control-plane`) is the always-on process.
- `next dev -H 127.0.0.1 -p <selected-port>` (default 38472), started by `start.bat` / `start.sh` through
  `ops/scripts/start-dashboard.mjs`. By default that launcher runs it as the
  supervisor's `web` role with `DODD_SCHEDULER=0`, beside a separate `scheduler` role
  (see "The service supervisor" below). With `DODD_SUPERVISOR=0`, or when the
  supervised start cannot bring web up, it starts `next dev` directly with the
  scheduler inside it, as before.
- It serves the pages and the `/api` routes.
- It reads content straight from disk on each request, behind small caches.

**The scheduler** runs as the supervisor's `scheduler` role in a supervised start, and
inside the dashboard process otherwise. Inside the dashboard, `instrumentation.ts` calls
`startEmbeddedScheduler()` (`@dodd/core-lib/embedded-scheduler`), which takes the
workspace's scheduler lease and then calls `startScheduler()` from `@dodd/jobs`:

- it is not awaited, so catch-up runs do not delay the first page;
- it is skipped when `DODD_SCHEDULER=0`, and the lease is never touched;
- with the lease held by another live process (a second dashboard or a supervised
  scheduler) it waits on standby, retries every 30 seconds and takes over when the owner
  exits, so at most one scheduler dispatches per workspace ([jobs.md](jobs.md), "One
  scheduler per workspace");
- without built-in `node:sqlite` it refuses to dispatch and the dashboard keeps serving;
- if it fails to start, the lease is released, the dashboard keeps serving and System >
  Jobs shows the scheduler as off.

**`GET /api/health`** is a read-only report per role (web, MCP, scheduler): live, pid,
uptime, core version and Next build id, plus the scheduler's lease state and owner pid.
With a live supervisor for the workspace it reads the supervisor's `.dodd/run/status.json`;
otherwise it reports this dashboard and probes the shared MCP port. Fields come from an
allowlist (`@dodd/core-lib/service-health`): no absolute paths, workspace name, lease or
instance ids, tokens, control port or log lines. The loopback Host guard applies, and the
supervisor's web readiness probe and doctor's `scheduler` row read it. It also carries
`jobs.cleanupNotVerified`: how many runs in the last 30 days a scheduler stop cancelled
without verifying that their process tree ended ([jobs.md](jobs.md), "Run outcomes"). The web
readiness probe uses `?scope=web`, which skips the MCP request.
Doctor warns when a supervised scheduler is on standby and the lease has no live
owner, or when the lease record is unreadable.

There is no OS scheduler entry. Jobs fire only while the
dashboard is running. Missed fires are caught up on the next start ([jobs.md](jobs.md)).

**The health widget** (Windows) is another process: the dashboard runs installed modules'
optional startup extensions, and the widget pack starts its own hidden process from that hook.

**Job runs** are child processes of the dashboard:
- `node <script>` for node jobs;
- `claude -p ...` for Claude jobs.

One lock file serializes them.

**The MCP server** (`services/mcp`) runs by default as one shared stateless
Streamable HTTP daemon (`http://127.0.0.1:38474/mcp`, unless `DODD_MCP_HTTP=0`), with
stdio kept as a `--stdio` opt-in. In a supervised start on the prod port 38472 the
supervisor owns it as the `mcp` role (reported ready in its status, kept running through
a web restart, stopped with the other roles); otherwise the prod dashboard launches and
supervises it via `instrumentation.ts`.
- Every Claude Code, Codex, and Antigravity session talks to the same HTTP
  server, with per-request harness/actor routing (`/mcp/<harness>`).
- Because HTTP mode is stateless, upgrading or restarting the dashboard and MCP
  daemon never requires closing open sessions.
- It writes task and inbox files itself, through `@dodd/tasks`, so it works
  over stdio or when started standalone.
- Only `dodd_brief` calls the dashboard, and it falls back to reading files.

**The optional external MCP bridge** (`services/mcp/bin/mcp-bridge.mjs`) is a
separate dashboard child, enabled only by `DODD_MCP_BRIDGE=1`. The prod dashboard
supervises it; staging leaves it alone. It binds `127.0.0.1:38475` by default and
requires a local bearer token, replacing that token with configured upstream
authentication for a fixed HTTPS MCP endpoint. MCP session and stream headers
are preserved. The child watches its parent and closes active streams on exit.
Settings and secrets come from the process environment, with no implicit vault
unlock or `.env` loading. The dashboard captures the credentials before starting
its scheduler and children and holds them for the bridge supervisor. Other
Dodd subprocesses launched by the dashboard filter those credentials at spawn.
[setup.md](setup.md) describes client registration and limits. Service URLs and
credentials belong to the workspace or an opted-in pack. `doctor.mjs` probes
authenticated local health when enabled in its environment. Upstream access
requires a separate check.

**The service supervisor** (library `ops/scripts/lib/service-supervisor.mjs`) runs
roles as sibling processes with separate readiness,
bounded crash restarts (then `failed`), size-capped redacted logs under `.dodd/logs/` and
state under `.dodd/run/`. Restarting web leaves the other roles running. One
scheduler lease per workspace (`@dodd/core-lib/scheduler-lease`, shared with the dashboard's
embedded scheduler) keeps a second scheduler of either kind from dispatching. The
scheduler holds a writer lock from Node's built-in SQLite module (Node 24 or newer) while it owns the lease. The operating system releases that lock when the
owner exits, so after a crash the next scheduler takes the lock and replaces the old
record, even if its PID has been reused. A stalled owner keeps the lock regardless of
heartbeat age. An unreadable or malformed lease blocks dispatch. The supervisor lock is
published atomically, fails closed on unreadable state and is taken over only after its
recorded owner is confirmed dead. A supervised scheduler that finds another owner
stays ready on standby, retries every 30 seconds and takes over once the lease is free.
It reports ready once it owns dispatch, also while boot catch-up runs, so a long
catch-up run is not cut short by the readiness timeout.

*Production start* (`ops/scripts/lib/supervised-start.mjs`, called by
`start-dashboard.mjs`): `web` (`next dev` on 38472, from the launcher's
full environment, with the MCP bridge still inside it), `mcp` (the shared MCP server, from
the environment without bridge credentials) and
`scheduler` (live jobs, from the launcher's environment without bridge credentials).
`mcp` is owned only on the prod dashboard port 38472 and not under `DODD_MCP_HTTP=0`; web then runs with
`DODD_MCP_HTTP=0`, so a web restart leaves MCP running and Ctrl-C stops it with the other roles. The role decides when it launches, after the
supervisor holds the workspace lock (a second launcher for the workspace is refused by the lock first). A healthy MCP server
that already answers on the port (an earlier unsupervised start, or another workspace's) is never stopped by the supervisor:
the role refuses as `already-running`. A server left by a dead supervisor of this workspace (its record names it and its pid
answers `/health`) is verified and stopped, and a fresh one starts. A listener on 127.0.0.1 that is not an MCP server makes
the role refuse as `port-in-use`; a listener bound on all addresses (`::`, `0.0.0.0`) is left alone too: on Windows the daemon still binds 127.0.0.1
beside it and the role becomes ready, while on Linux and macOS that bind fails and the role refuses as `port-in-use`. The launcher reports the role as `[mcp]` output, in its summary line and in the
supervisor status. "MCP ready" in the supervisor status holds only when the role is ready; with a refused role, or off 38472
where there is none, `/api/health` reports what answers on the MCP port for this workspace.
The scheduler is launched only once web is ready, when the launcher has committed to
the supervised start; a start that falls back never ran it, so no due run is begun or
cut short there. Ctrl-C, SIGTERM, SIGHUP and a control `stop` are honoured from the
moment the launcher starts: one that arrives while web is still starting stops web at
once, starts no other role and ends the launcher. Role output is echoed to the window with a `[web]` or `[scheduler]` prefix and kept in
`.dodd/logs/<role>.log`. A web crash, or `service-supervisor.mjs restart web --ws
<workspace>`, restarts web only: the scheduler and a running job continue. Ctrl-C,
`stop-running` (which asks the workspace's supervisor to stop, only when one of its
roles owns the requested port, before it looks at the port; on macOS and Linux its
fallback tree walk also ends `start-dashboard.mjs`) or
`dodd update` stops every role it owns: the scheduler gives a running job two seconds, then cancels
it and records it as interrupted, so the next start does not run it again. The stopped launcher's window stays open. If web gives up after
its restart budget, the launcher stops and exits. Fallback to the direct start:
`DODD_SUPERVISOR=0`, no `DODD_HOME`, another supervisor already running the
workspace or a supervisor that fails to start, or web not ready within five minutes. `dodd service` is later work.

*Pack services* run as roles too: one `pack-<id>` role per service of an active pack, as
`pack-services.mjs` discovers them (the pack gate and contributions apply, so a held,
disabled or undeclared service gets no role). They start with the scheduler, only once
web is ready, from the same environment, and stop with Dodd. Each role is
`supervisor-roles/pack-service.mjs`: it runs the service's `check` and, if that fails,
`prepare` (up to two minutes before it counts as not ready), then the `start` command
through the shell, writes a token heartbeat (`.dodd/run/pack-service-<id>.heartbeat.json`)
and on stop ends the service's process tree. The service's environment has the wrapper's
internal keys removed. A crashed service (non-zero exit) is restarted with back-off like
any role; one that exits cleanly (0) is recorded as stopped (`service-stopped`) and not
restarted. Every launch, a restart included, re-checks discovery: a service whose pack is
now held or off, or that is no longer declared, is refused and not started (turning a pack
off does not stop a service that is already running; Versions and updates says a restart applies
it). The heartbeat records the service's pid, spawn time and creation time, so after a hard
kill of the supervisor (without its tree) the next supervisor ends the service it left,
proven by the stale record's token and the creation time (on Windows an orphan is found
by its recorded parent pid), before it starts a new one. A service still running from an
earlier unsupervised start is left alone and gets no role. While a supervisor owns the workspace, `pack-services.mjs
start` (used by `dodd update`) starts nothing and reports each service as
`supervised` when the supervisor has a role for it that is starting, ready or waiting to restart, as
`not-started-yet` while the role waits its turn, and else as `not-running` with what to do; `prepare` and `stop`
are unchanged. Known limits: `list` shows a supervised
service as `stopped` (it reads only the detached services' records); roles start one after
another, so a slow `prepare` delays the services after it.

*Isolated CLI* (`ops/scripts/service-supervisor.mjs`): runs web, MCP and the scheduler
on fixture ports for testing. It binds loopback only,
refuses ports 38472-38475, and refuses a real scheduler unless the workspace has
`scheduler.paused: true` (or `--allow-live-jobs`). It starts only in a workspace made by
`fixture` (marked `.dodd/supervisor-fixture.json`) unless `--allow-real-workspace` is given.
Roles get an allowlisted environment, so provider keys and MCP bridge credentials are not
passed on; the role variables (`DODD_SERVICE_TOKEN`, `DODD_SUPERVISOR_*`, `DODD_STANDIN_*`)
are internal and not configuration. `status`, `restart`,
`probe` and `stop` use a token-protected loopback control port and keep answering while
web is down. `fixture --dir <empty>` writes a disposable workspace for trying it.

**The sessions readers** (`apps/control-plane/scripts/<agent>-sessions.cjs`)
are child processes the dashboard spawns to scan an agent's transcripts, one
reader per agent with the same flags and output: `claude-sessions.cjs` for
Claude Code's under `~/.claude/projects/`, `codex-sessions.cjs` for Codex's
under `~/.codex/sessions/`. What they share (search, secret masking, the
timeline cap) is `sessions-shared.cjs`; the agents are listed in
`lib/session-agents.ts`. They only read. `read-home.cjs` is a child process, too: it reads one home for
System > Providers; what a home holds is in `home-files.cjs`, which the counts on Sessions share. Each Claude Code and Codex row says who
started the session (`startedBy`: `agent` when T3 Code says that its first message
came from another thread, a schedule or T3 Code's tools and not from a person
typing, when it continues a delegated thread, or when Codex recorded a subagent;
otherwise `me`) and where it ran (`ranIn`: `t3`, `terminal`, `desktop`, `other`, or
null when the file does not say). Antigravity's files say neither. `--by me|agents|all`, in
`GET /api/sessions` `by=`, keeps one kind; without it everything is listed.

**The list over all agents** (`lib/data/session-list.ts`, `GET /api/sessions/list`,
shapes and parameters in `lib/session-list.ts`) shows the sessions of Claude Code,
Codex, T3 and Dodd's jobs as one, newest first. The readers' `--tree` gives it
every session with its subagents; a subagent stands only below its parent. A
session that the run store or its prompt knows as a scheduled run is a `job` and
counts as an agent's. The project, the task and the mission come from links that
exist: the task that lists the session, the session log that names it. A folder
or a file that can't be read is named in `sources`, and a folder's last known rows
stay. Only a session in which nobody said anything is left out. A session that
lies in two folders shows the copy written last.
`GET /api/sessions?detail=<where>:<id>` opens a session or a subagent by its
address. With a session log that can't be read it opens all the same and says
`logsUnread`; the other logs still say their missions. With a task file that can't
be read it says `tasksUnread`, and the list names the file in `sources`. Whether
the session's folder is there (`cwdExists`) is looked at on every request.
Both routes give a signed-in owner the same over remote access.

**The session search index** (`scripts/sessions-index.cjs`, asked through
`lib/data/session-index.ts`) holds what was said in the Claude Code and Codex
sessions and their subagents: no tool calls, results, thinking or text a harness
adds (`sessions-said.cjs`). It is a SQLite file (FTS5) in
`.dodd/cache/sessions-index/`. Secrets are masked before a text is stored. One
child process keeps it up to date and gives itself a lower priority. It starts
when somebody asks and a session changed, never by a timer or when Dodd starts,
and reads only the new end of a file. No question waits for it. The text of a
session whose file is gone is overwritten in the index, not only hidden. Until the
index's journal is empty too, the index holds a mark (`cleanup`), and the dashboard
starts the builder again for it alone. A staging copy leaves `.dodd/cache/` out. After a
change of the mask, of the tables or of what counts as said, raise
`INDEX_VERSION`: the index is then built again.

## Data on disk

Everything lives in the workspace. The paths below are relative to it.

### Content (`content/`), yours, plain markdown

| Path | What |
| --- | --- |
| `missions/<YYYY-MM-DD-slug>/README.md` | A mission. `status:` in its frontmatter. Sessions in `sessions/<date-slug>/`. |
| `roadmaps/<slug>/README.md` | A high-level roadmap (`roadmap.yaml`, optional `streams/*.{yaml,json}`) spanning missions and sessions. Its project: [tasks-and-mcp.md](tasks-and-mcp.md), "The project of a roadmap". |
| `vault/{decisions,learnings,lessons}/<slug>/README.md` | Long-term reference. |
| `projects/<slug>/` | Project pages. Older workspaces also keep them in `projects/work/` and `projects/personal/`. |
| `inbox/<date>-<slug>.md` | The brain dump. Triaged notes move to `inbox/triaged/<YYYY-MM>/`. |
| `tasks/T-0001-<slug>.md` | One file per task. Comments in `tasks/comments/<id>.jsonl`; answers to its questions as immutable records in `tasks/comments/<id>.answers/<Q>.r<rev>.json` ([tasks-and-mcp.md](tasks-and-mcp.md), "Task delivery"). |
| `ops-runs/<job>/<YYYY-MM>/<YYYY-MM-DD>-<job>.md` | Reports written by jobs. |

Markdown frontmatter uses YAML by default. An explicit `---json` opener selects
JSON. The shared module in `packages/core-lib/src/frontmatter.mjs` rejects
other languages and never interprets the body when writing. A closing fence
is an LF/CRLF line containing only `---` and optional trailing spaces or tabs
(or that line at end of input). Unicode separators inside JSON remain data. An
unterminated block stays in the body. Dashboard YAML timestamps are dates,
while task and lesson readers keep date strings. The dashboard selftest guards
against reintroducing an engine-selecting parser.
For the readers of this module a header has a limit for its size when written
out as JSON, 100,000 characters; one above it is treated like one that can't be
parsed (`HeaderTooLargeError`). A date counts with its time, for every reader.
Changing a task, an inbox note or a mission's status, marking a report as read,
filing and processing a note, accepting, verifying, merging or moving a lesson,
and writing a session log neither change such a file nor write a header above
the limit. Not measured: links that are rewritten after a rename, content moved
with `move-content.mjs`, and the report of a Codex job.
A file that is changed and written back is read with `readToWrite`
(`packages/core-lib/src/read-to-write.mjs`). One that isn't UTF-8, such as a
note saved in Windows-1252 or UTF-16, is refused (`NotUtf8Error`) and stays byte
for byte: written back, its letters would be lost. The page says to save it as
UTF-8; Dodd doesn't guess the encoding. This holds for inbox notes, tasks,
mission statuses, reports marked as read, links after a rename, lessons, Claude
Code's `MEMORY.md` and `dodd.config.yaml`. Reading and deleting such a file
work as before.
An empty JSON header means empty metadata. JSON key edits preserve untouched
source text, including integers beyond JavaScript's safe numeric range. The
shared patcher uses JSON token offsets for JSON edits; lesson verification also
uses this path rather than reserializing the whole header.

### Machine state (`.dodd/`)

The layout map is data: `STATE_LAYOUT` in `packages/core-lib/src/state-layout.mjs` records each location's owner, lifetime (durable, log, rebuildable, transient, machine), sensitivity, backup rule (required, optional, never) and whether a private restore needs it. Pack-owned local state goes in `packs/<id>/` (one folder per pack, never deleted on disable, backed up by default). A lock file (any name ending `.lock` or `.lock.json`) is transient and never backed up wherever it is (`LOCK_NAME`); the layout self-test fails when core source names a lock that rule does not cover. `node ops/scripts/state-inventory.mjs [--ws <workspace>] [--json]` lists what a state folder holds against the map. It is read-only: it opens no state file (it reads only the tracked outcome files, to count the valid ones), moves nothing, tells a location that is `empty` from one that was never written (`absent`, [state-outcomes.md](state-outcomes.md)), and reports unknown paths and legacy locations (`inbound/`, which may later map to `packs/<id>/`; the targets are proposals) for review. `node ops/scripts/state-backup.mjs` backs the folder up and restores it by the same rules ([maintenance.md](maintenance.md), "Backups"). The table below is the human summary.

| Path | What | Safe to delete? |
| --- | --- | --- |
| `jobs/run-state.db` | Every run, its status, cost, next due. | No. History, failure streaks and catch-up depend on it. Stop the dashboard first if you must. |
| `jobs/logs/<job>/<runId>.log` | One log per run. | Yes. There is no automatic cleanup. |
| `jobs/scheduler.log` | Scheduler log, rotated at 2 MB. | Yes. |
| `run/` | `scheduler.lease.json` and its persistent writer lock file `scheduler.lease.json.lock`: written by whichever scheduler owns dispatch (the dashboard's embedded one or a supervised one). The supervisor adds `status.json`, `supervisor.lock.json`, `role-<name>.json` (pid and ownership token), `scheduler.heartbeat.json`, `control-token`. The stock launcher adds `dashboard-owner.json` (workspace, port and OS launcher creation identity) for verified fallback stop. | Remove only when the dashboard, the supervisor and all scheduler processes are stopped. Ownership records are transient; never manufacture one or restore it as authority to stop a process. |
| `logs/<role>.log` | Supervisor preview: one redacted log per role, capped with one rotation (`.1`). | Yes. |
| `supervisor-fixture.json` | Marks a disposable workspace made by `service-supervisor.mjs fixture`. | Yes, but `start` then refuses the workspace. |
| `jobs/jobs.lock` | Run lock (pid and start time). | Only while the dashboard is stopped. |
| `jobs/prompts/<job>.md` | The last rendered prompt of each Claude job. | Yes. |
| `jobs/inbox-digest/last-sent.json` | When the digest was last sent. | Yes, but the digest may be sent again. |
| `cache/inbound/*.json` | Rows written by independently installed Inbound packs. | Yes. Refilled on the next fetch. |
| `cache/github-inbound.json` | Last good GitHub search results. | Yes. The next Inbound load blocks on `gh` once. |
| `cache/sessions-index/` | The search index over what was said in your sessions: private text, never in a backup. `builder.db` is only the lock of the process that writes it. | Yes. It is built again when somebody searches. |
| `cache/upstream/state.json` | upstream-watch cursors. | Not without reason: it re-baselines and drops unreported drift. |
| `inbound/archive.json` | Rows you archived in Dodd on Inbound. | No. |
| `activity/<YYYY-MM>.jsonl` | The activity log. | No. |
| `decisions/Q-*.json` | Questions in the decisions queue. | No. |
| `decisions/R-*.json` | Rounds of questions with what was sent; `R-*.draft.json` holds what is typed and not sent. | No. |
| `triage-unfinished.json` | The tasks made from a note that could not leave the inbox yet. An entry goes when the note is processed and has left; one of a note that left another way stays. | Yes. Processing such a note again then makes its tasks a second time. |
| `sessions/dismissed/<id>` | Sessions you dismissed. | No, or they come back as untracked. |
| `tasks/ids/` | Reserved task ids. | No. A deleted id could be issued again. |
| `activation/` | Approved revisions of workspace skills, pinned checks and project app code: `state.json`, `objects/`, `requests.json`, and the delivered copies in `out/` ([activation.md](activation.md)). | No. Without `state.json` these kinds pause until the owner approves the current set again. `out/` and `staging/` are rebuilt. |
| `restore-incomplete.json` | Written by `state-backup.mjs restore` before its first write, removed once every file verifies. | No: it marks an interrupted restore. Rerun the restore, or give it up with `state-backup.mjs abandon-restore`. |
| `state-backup.json` | The last `state-backup.mjs create`: destination, temp folder and times. | Yes, but `status` then cannot report a partial backup an interrupted create left. |
| `lessons/index.json`, `lessons/sessions/` | The lessons hook's parse cache and per-session "already injected" sets ([lessons.md](lessons.md)). | Yes. Rebuilt on the next hook run. |
| `lessons/fired.jsonl` | One line per injected lesson, guard decision and Stop continuation. | Yes, but it is the record of which lessons fired. |
| `lessons/queue.json` | Lesson candidates and their decisions, recurrences, escalations, the memory baseline (written by lessons-intake, Review and the Lessons page). | No: rejected candidates would be offered again and recurrence counts lost. |

## Writes are atomic

Every file Dodd writes goes through `writeFileAtomic` (`@dodd/core-lib`): it
writes a temp file next to the target, then renames it. A crash leaves either the
old or the new file, never half of one.

Edits that can race carry a version check:

- tasks take `ifUpdated`;
- inbox notes take `ifMtime`.

A stale edit gets HTTP 409 (or an MCP error) instead of overwriting.

Two operations touch several files and are **not** atomic as a whole. Each file
is still written atomically. Both validate everything first:

- **Triage** creates tasks, then moves the note.
- **Renaming a note** renames it, then rewrites the links to it in other documents.

## Caches

The dashboard reads from disk on each request, so the caches exist only to make
repeated reads cheap.

- **`reuseWhileUnchanged`** (`lib/content-watch.ts`)
  - Watches the content folders recursively.
  - Reuses a computed result (item list, report list, link index, content
    health, missions by session) while nothing has changed, for at
    most 30 seconds.
  - On Windows, a change event counts only if the file's modification time moved,
    because reads also raise events there. Elsewhere new rights of a file count too.
  - A dashboard write bumps the generation at once.
- **Parsed documents** (`lib/data/doc-cache.ts`): keyed by path and the file's
  dates, size and number, at most 12,000. The startup code and the pages share
  them.
- **Read ahead after a start** (`lib/data/read-ahead.ts`, not in `next dev`): the
  documents of the lists, then what Health needs, the tasks, the notes whole and
  their links. In short pieces while no page is waited for; only the task list is
  read in one piece, as a page would read it.
- **GitHub Inbound**: stale-while-revalidate.
  - Fresh results are kept for 60 seconds.
  - After that the last result is served at once and refreshed in the background.
  - The last good result is also kept in `.dodd/cache/github-inbound.json`, so
    only the first load on a new machine waits for `gh`.
- **Sessions list**: 30 seconds. Session detail is cached by transcript size and
  modification time, for the last 8 opened.
- **Module declarations** (`contributes`): rechecked at most every 2 seconds,
  against the modification times of `dodd.config.yaml` and the manifests.

## Safety rails

**Local only.** The dashboard binds 127.0.0.1. `middleware.ts` guards every
request (pages and `/api`, any method) except Next's static assets
(`/_next/static`, `/_next/image`) and the favicon:

- the Host must be `localhost`, `127.0.0.1` or `::1` (reads included), which blocks
  DNS rebinding: a page on another name that is re-pointed at this machine cannot
  read session transcripts, tasks or job logs;
- on a write (not GET, HEAD or OPTIONS), if an Origin is sent, it must match the
  Host, which blocks cross-site requests from pages in your browser.

Requests without an Origin, such as curl or scripts on the machine, pass on Host
alone. `DODD_TRUSTED_HOSTS` (comma-separated names) adds hostnames that point at this machine, such as `dash.dodd`, and keeps both checks. `DODD_ALLOW_REMOTE_WRITES=1` turns the write checks off; reads keep the Host check. A proxy in front of the dashboard (a remote-access pack's gateway) must forward a loopback Host (`127.0.0.1:<port>`) or have its name in `DODD_TRUSTED_HOSTS`.

**Paid runs are opt-in.**
- Claude jobs ship with `enabled: false`.
- A broken `dodd.config.yaml` forces every Claude job off.
- Run now asks for confirmation on a Claude job.
- Schedule changes, resuming, and switching a job on (from System or the CLI)
  never start a run ([jobs.md](jobs.md), "Switching a job on").

The default for a definition that leaves out `enabled` is `true`. A Claude job
you write yourself must say `enabled: false` to start off.

**Safe rendering.** Markdown is rendered with raw HTML turned into text, except a
short list of attribute-free tags (`details`, `summary`, `kbd`, `b`, `i` and
similar).
- Links are limited to http(s), mailto, anchors and relative paths.
- Images may also use `data:image/png|jpeg|gif|webp`.
- A picture from another website loads only after a click ([dashboard.md](dashboard.md),
  "Pictures from other websites").
- Transcripts, brain-dump notes and comments are rendered as React elements,
  never as HTML.

**No secrets in the core.** `ops/scripts/leak-scan.mjs` fails on emails, tokens,
personal paths and, with a denylist, org terms in tracked files. CI runs it with
`--require-denylist`.
