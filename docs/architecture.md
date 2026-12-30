# How Dodd is built

Dodd is a dashboard, a scheduler, a tool server for agents and a plugin. All of it runs on your computer and works on plain files. There is no
Dodd server.

## Three folders

| Folder | Holds | Changes when |
| --- | --- | --- |
| **Core** (this repository) | All code. No personal data | You update Dodd |
| **Workspace** (`DODD_HOME`) | `content/` (your Markdown), `dodd.config.yaml`, `content.yaml`, `.env`, `.dodd/` (machine state), `CLAUDE.md` | Every day |
| **Packs** (optional) | Extra jobs, pages, skills and tools | You install or update one |

The workspace names the other two: `start.bat` has the core's path, `moduleRoots` in `dodd.config.yaml` the packs, `CLAUDE.md` imports the packs'
instructions, and `.claude/settings.json` registers their plugins. These load only in sessions started in the workspace. [attach.md](attach.md) brings a
short version to other folders.

## Processes

```mermaid
flowchart LR
  A["Claude Code, Codex, Antigravity"] -->|":38474/mcp"| M[mcp]
  B[Browser] -->|":38472"| W[web]
  S[scheduler] -->|starts| J["jobs: node or claude -p"]
  M & W & J --> F["content/ and .dodd/"]
```

**The service supervisor** starts and watches these roles beside each other. One can restart while the others go on.

| Role | What it does |
| --- | --- |
| `web` | The dashboard, `http://127.0.0.1:38472`: Next.js, pages and `/api` |
| `scheduler` | Starts due jobs, one at a time. Nothing fires while Dodd is stopped; missed jobs are caught up at the next start ([jobs.md](jobs.md)) |
| `mcp` | One [tool server](tasks-and-mcp.md#the-dodd-mcp-server) for all agent sessions, `http://127.0.0.1:38474/mcp`. It keeps no session, so it can restart at any time |
| `pack-<id>` | A service of a pack, once `web` is ready ([modules-and-packs.md](modules-and-packs.md)) |

- A role that crashes is started again a few times, then marked `failed`. `dodd status` and `GET /api/health` show each role.
- A downloaded release runs `next start` on its finished build. A clone runs `next dev`.
- **One scheduler per workspace:** it holds a lease. A second one waits and takes over when the first ends.
- `DODD_SUPERVISOR=0` starts the dashboard alone, with the scheduler inside it. `DODD_SCHEDULER=0` starts no scheduler. `DODD_MCP_HTTP=0` starts no
  shared tool server; agents can then start their own over stdio.
- `dodd stop` stops only a process that it can prove was started for this workspace and port. Otherwise it refuses with exit code 2, and you stop that
  process yourself.
- When Dodd's main process is killed, the roles end by themselves within a few seconds, the dashboard too. On macOS and Linux, after a normal start, `dodd stop`
  also ends a dashboard that stays, once it has proved that it is the one that this process started.
- Another port (`dodd start --port <n>`) lets two workspaces run at once.
- To try the roles without touching your workspace, use `node ops/scripts/service-supervisor.mjs fixture --dir <empty folder>`.

**The MCP bridge** is optional (`DODD_MCP_BRIDGE=1`). It passes one outside MCP server through `127.0.0.1:38475` and adds that server's credentials, so
the agents don't hold them.

**Session readers** (`apps/control-plane/scripts/<agent>-sessions.cjs`) read the transcripts that the agents write to your disk. A search index of what was
said, with secrets masked, is in `.dodd/cache/sessions-index/`. That is private text; no backup holds it.

## Code

```text
apps/control-plane/        the dashboard
services/jobs/             scheduler: planning, catch-up, running, command line
services/mcp/              the tool server
packages/core-lib/         workspace paths, atomic writes, locks, shared helpers
packages/job-config/       schemas of jobs and of dodd.config.yaml
packages/run-state/        run history (SQLite)
packages/claude-runner/    runs claude -p for jobs
packages/tasks/            tasks, inbox, comments, questions, activity
packages/lessons/          lessons and their queue (plain ESM, the hooks load it without a build)
packages/activation/       holds skills, checks and project code at the version you approved
packages/content-index/    full-text search
packages/project-context/  what agents know about a project, and proposed changes to it
packages/roadmaps/         roadmaps
packages/ui/, view-kit/    components; the script and styles for sandboxed reports
modules/                   the core's own jobs
plugins/dodd/              the plugin: skills, an agent, hooks
plugins/dodd-maintainer/   skills for developing Dodd itself; off unless a workspace enables it
migrations/                changes that existing workspaces need
templates/workspace/       what a new workspace starts with
ops/scripts/               setup, update, checks, release
```

A finished build must run from another folder than the one it was built in. Don't use `import.meta.url` for paths in server code:
`runtime-import-meta.mjs` replaces it, and `relocated-build-smoke.mjs` tests it.

## Data on disk

### Your content (`content/`)

| Path | What |
| --- | --- |
| `missions/<date-slug>/README.md` | A mission; its sessions in `sessions/<date-slug>/` |
| `roadmaps/<slug>/` | `README.md` and `roadmap.yaml` ([Roadmaps](tasks-and-mcp.md#roadmaps)) |
| `vault/{decisions,learnings,lessons}/<slug>/README.md` | What you want to find again |
| `projects/<slug>/` | Project pages; in older workspaces also in `projects/work/` and `projects/personal/` |
| `inbox/<date>-<slug>.md` | Notes; processed ones move to `inbox/triaged/` |
| `tasks/T-0001-<slug>.md` | One file per task; comments and answers in `tasks/comments/` |
| `ops-runs/<job>/<month>/` | Reports of jobs |

Frontmatter is YAML. A file that starts with `---json` has JSON.

### Machine state (`.dodd/`)

`node ops/scripts/state-inventory.mjs` lists each place, its owner and whether a backup needs it; the data is `STATE_LAYOUT` in
`packages/core-lib/src/state-layout.mjs`. What you may delete:

| Path | What | Delete? |
| --- | --- | --- |
| `cache/` | Search index, fetched lists | Yes; it is built again. Only `cache/upstream/` loses what it has not reported yet |
| `logs/`, `jobs/logs/`, `jobs/scheduler.log`, `jobs/prompts/` | Logs and last prompts | Yes |
| `run/`, `jobs/jobs.lock` | Who runs now | Only while Dodd is stopped |
| `jobs/run-state.db` | Every run, its cost, what is due next | No |
| `decisions/`, `activity/`, `tasks/`, `sessions/` | Questions, history, used task numbers and keys | No |
| `activation/` | What you approved | No; everything would wait for your approval again |
| `lessons/queue.json` | Lesson proposals and your decisions | No; rejected ones would come back |
| `lessons/activations.json` | Which lessons you approved | No; no lesson is shown until you approve again |
| `inbound/archive.json` | What you archived in Inbound | No; it would come back as new |
| `knowledge-updates/`, `proposals/`, `feedback/` | Proposed changes with the old text, ideas, reports | No |
| `machine.yaml`, `pack-grants.json`, `project-grants.json` | Folders on this computer, and what packs and apps may do | No. A backup leaves the two grant files out: grant again on a new computer |
| `packs/<id>/` | A pack's own state | No |

## Rules the code keeps

**Writes are atomic.** `writeFileAtomic` (`@dodd/core-lib`) writes a temporary file and renames it. An edit that can meet another carries the version it
was based on (`ifUpdated` for tasks, `ifMtime` for notes) and gets 409 when it is old. An edit by hand leaves a task's `updated` as it was, so the
dashboard also sends what it saw (`ifValues`), and the MCP tools end `updated` with a mark of the properties and notes. Processing a note and renaming one touch several files; each file is
safe, the whole is not.

**A file that isn't UTF-8 is never written back,** because its letters would be lost. The page asks you to save it as UTF-8; reading and deleting still work. A task's new comment is only added to the older ones, whatever their encoding.
The code for it is `packages/core-lib/src/read-to-write.mjs`.

**The disk is the truth.** Memory holds only caches that can be built again. The content folders are watched; a cached result lives at most 30 seconds.
A list from GitHub is shown at once and refreshed behind it.

### Safety rails

**Local only.** The dashboard listens on 127.0.0.1. `middleware.ts` checks each request:

- The Host must be `localhost`, `127.0.0.1`, `::1` or a name in `DODD_TRUSTED_HOSTS`. That stops websites that point their name at your computer.
- A write with an Origin must come from the same Host. That stops other pages in your browser.
- A script on your computer sends no Origin and passes. Any program that runs as you can use the API.
- `DODD_ALLOW_REMOTE_WRITES=1` turns both checks off for writes. A proxy in front must send a loopback Host.

**Jobs that cost money are off** until you switch them on. A broken `dodd.config.yaml` keeps all Claude jobs off, **Run now** asks first, and changing a
schedule on System > Jobs never starts a run. In a job you write yourself, set `enabled: false`: the default is on.

**Text is never code.** Raw HTML in Markdown is shown as text, except a few plain tags. Links are http(s), mailto or relative. A picture from another
website loads after a click.

**No secrets in the core.** `leak-scan.mjs` fails on keys, addresses and private paths ([shipping.md](shipping.md#the-scan-before-a-push)).
