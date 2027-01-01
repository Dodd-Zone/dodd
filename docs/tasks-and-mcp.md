# Tasks, questions, session logs and the MCP server

What agents and you write down in a workspace, and the tools for it. The formats belong to `packages/tasks`
(`@dodd/tasks`). The dashboard, the MCP server and the command line use the same code, and every write is on disk before
the call returns. You can also edit the files by hand.

## Tasks

One Markdown file per task: `content/tasks/T-0042-<slug>.md`.

```markdown
---
id: T-0042
title: Fix the digest time zone
status: todo
owner: ai
priority: p2
due: 2026-11-03
project: dodd
labels: [notify]
sessions: [<session id>]
links: ["[[2026-10-01-x]]"]
created: 2026-10-30T09:12:00.000Z
updated: 2026-10-30T09:12:00.000Z
---

Notes. Checklist lines toggle in the dashboard:

- [ ] first step

## Brief

What an agent needs to do the task without asking.

## Acceptance evidence (optional)

What was checked, where, and what is still open.
```

| Field | Values |
| --- | --- |
| `title` | 1 to 200 characters |
| `status`, `priority` | ids from the task settings (built in: `todo`, `doing`, `blocked`, `waiting`, `done`, `dropped`; `p1`, `p2`, `p3`) |
| `owner` | `me` or `ai`: whom the task is for |
| `due`, `scheduled` | `YYYY-MM-DD`, a day that exists |
| `project` | a project key or name, stored as the key; or free text up to 120 characters |
| `labels` | up to 20, each up to 40 characters |
| `estimate`, `jira`, `waiting_on`, `source` | short texts; leaving the status `waiting` clears `waiting_on` |
| `sessions`, `links`, `refs` | up to 500, 50 and 50; `refs` are paths on this PC |
| `repo`, `branch`, `worktree`, `pr`, `worker` | the code work: checkout path or `owner/name`, branch, worktree path, pull request address, `{ session, harness }` of the session on it |
| `id`, `key`, `created`, `updated`, `done_at` | set by Dodd. The key (`ATLAS-12`) belongs to the project and changes when the task moves; `id` never does. Both work wherever a task is named (`presence_set` stores the `id` for a key, and refuses a key that no task or more than one carries), except in the `task` field of `session_log_write` and the roadmap tools: give the `id` there. (`dodd log write --task` takes both.) |

- **Writes are strict,** reads are tolerant: an unknown field is refused, but keys you add by hand stay, as you
  wrote them (`1.10`, a comment). One value without a list (`labels: urgent`) is a list of one.
- **Two writers:** pass the `updated` value you read as `if_updated`. A stale edit is refused instead of overwriting. The MCP tools end
  `updated` with a mark of the properties and notes (`…Z#1f3a9c2e7b40`), so an edit of them by hand counts, too; a comment in the
  header doesn't. Pass it back whole; without the mark, only the time of the last save is compared.
- **Ready for an agent:** owner `ai`, a status of the category `open`, a `## Brief`, and no later `scheduled` day.
- **A damaged file** shows as an open task "Broken task file: <file>", first in the list (a filtered `task_list`
  names it in `broken_files`). Dodd doesn't change it: repair it by hand. The other tasks load as usual.
- **Delete** moves the task and its comments to `content/.trash/tasks/`; Tasks, Settings, Trash brings it back. Its id and key are never given to another task,
  and neither is the old key of a task that moved.
- **Comments** are in `content/tasks/comments/<id>.jsonl`: from `me` (the dashboard), an agent's name (the MCP server) or `api`;
  delivered answers to questions are in `<id>.answers/`.

### Task settings

`content/tasks/settings.yaml` holds projects, statuses and priorities. Edit it in Tasks, Settings, or by hand. A project is
added on the Projects page, and its own data live in its [manifest](project-context.md#portable-manifest-and-machine-registry).

```yaml
defaultProject: CSA               # where a task that names no project goes
projects:
  - { key: CSA, name: Customer support automation }   # 2-10 capitals or digits, a letter first
statuses:                         # the order of the board
  - { id: todo, label: To do, category: open }
  - { id: review, label: In review, category: active }
  - { id: dropped, label: Dropped, category: closed, board: false }
priorities:                       # highest first
  - { id: p1, label: p1 (urgent), tone: danger }
```

- **The category** decides what a status means: `open`, `active`, `waiting`, `blocked` or `closed`. Keep at least one `open` and
  one `closed`.
- **Removing** a status, priority or project moves its tasks to the one you pick, else to the first open status, no priority or
  no project. Tasks that couldn't be moved are named in `notMoved`; send the same `remap` again to finish.
- **A damaged settings file** is named, and never overwritten. Until it is repaired, no settings are saved and no task is made.
- A save keeps your comments, except those of an entry you remove. Where it can't, the dashboard asks first (422 with `code: "comments"`).

### From the command line

- `dodd task-get T-0042 --ws <workspace>` prints one task as JSON, without the dashboard. `--if-updated <revision>` fails with
  `stale` when it changed.
- `dodd log write --file <summary.md>` saves a session log ([below](#without-the-mcp-server-dodd-log-write)).
- `dodd setting-names <file>` prints the names in an env, compose, JSON, YAML or TOML file, never a value. Use it
  instead of reading a file with secrets.

### Actions a project view can be granted

A [project view](project-hub.md) can be granted these on its own project: `task.get`, `task.update` (`if_updated` is required; it
can't change the project, links or code fields) and `knowledge.propose` (it proposes, you apply); its other actions are in that page.
A [pack](modules-and-packs.md#scoped-action-handles) can be granted `task.get` only. Everything outside the grant answers
`out-of-scope`, also when it doesn't exist.

## Shared counts

`buildCounts()` (`@dodd/tasks/counts`, `GET /api/counts`) is the only counter for waiting, overdue, due today, open tasks and failing
jobs, in total and per project. Each number has `now`, `yesterday` and `days` (14 values, today last).

- Past days are worked out from stored times. `pastPartial: true` marks a number whose past rests on an assumption.
- `partial: true` means "at least"; `null` means that the source can't be read. `unread` names the source. It is never shown as 0.
- Projects are ranked by 3 × waiting + 2 × overdue + due today, then by the latest activity.

## The brain dump (inbox)

A note is `content/inbox/<YYYY-MM-DD>-<slug>.md`, at most 20,000 characters. A first line like "test file: call Ann" names it
"test file": at most 80 characters, then a colon and a space. Otherwise the first line is the name.

- **Triage** turns a note into tasks and moves it to `content/inbox/triaged/<YYYY-MM>/`. Doing it twice makes no second task. In a session, use `dodd:triage`.
- **Archive** moves it without tasks. **Move back to the Inbox** undoes that.
- **Delete** moves it to `content/.trash/inbox/`.

## Decisions queue

For a question that can wait for you: `.dodd/decisions/Q-*.json`, with 3 to 500 characters and 2 to 6 options. You answer it in
[Review](dashboard/review.md). These are not the Library's `vault/decisions/`, which are written-up decisions.

| Who asked | How the answer gets there |
| --- | --- |
| A task | As a comment on the task, at once. |
| A Claude job | In the prompt of its next run; it counts as delivered when that run succeeds. |
| A session | It reads it with `decision_get`. Nothing wakes the session. |

- An answer that a page gives is bound to the question as it was shown. If something changed since, it answers 409 and saves nothing.
- Each answer is kept as a numbered file, `.dodd/decisions/<Q>.revs/<N>`, that is never changed; the highest number counts. Back up the whole
  `decisions/` folder and don't delete its side files.
- `POST /api/decisions/:id/answer` and `/withdraw` take `expected` and `request_id`, both or neither. `shown` is optional and needs these two.
  The same request sent again saves nothing new. 503 with `retry: true` means: send the same request again.
- `decision_get`, `decision_list` and `task_get` finish a delivery that was cut short.
- An answered or withdrawn question of a job or session also leaves a short record in `content/outcomes/decision/`
  ([state-outcomes.md](state-outcomes.md)).

## Rounds of questions

Several questions that belong together, answered on one page, `/review/round/<id>`. An agent asks with `round_ask`: 1 to 30 questions, each a single
choice, several, or free text. At most 20 rounds wait at a time.

- Only you answer. The tools can ask, read, reply and withdraw, and never see what you typed and didn't send.
- You can change a sent answer until an agent has read it.
- **Discuss before deciding** puts your note under the question and leaves it open. The agent answers with `round_reply`.
- When a question changed while you answered, nothing is sent, and the page names it.
- A round can name one document that all of it is about, such as the plan, and each question one of its own. Both are Markdown files under `content/`.
- `.dodd/decisions/R-<id>.json` is the round, `R-<id>.draft.json` your unsent text.
- `dodd_brief` names each round that waits with how many answers were sent, never what you typed: the first few with their title, the others by id. When one can't be read, the number is "at least". `activity_list` and the Feed have its title and a number only.
- In the numbers a round is one decision, once an answer was sent and nothing of it is open.

## Code work fields and PR drift

The GitHub pack's job `task-pr-drift` (off by default) finds open tasks whose pull requests are merged or closed. It asks one question per task in
Review: what acceptance work remains? It never changes a status. **Snooze for 7 days** asks again later. Details are in the pack's README.

## Session logs

At the end of a session an agent writes one `summary.md` (`dodd:session-summary`), or a `handoff.md` for unfinished work (`dodd:handoff`). Both go into
a folder of the mission's `sessions/`, or of `content/missions/general/sessions/`.

A Claude Code session is **tracked** when a task lists it, a log names its id, you dismissed it, or it is a job run. The brief counts the others of
the last 7 days that you started.

### Writing a session log from anywhere (`session_log_write`)

The MCP tool writes into the workspace, whatever folder the session runs in. It takes `session_id`, `kind` (`summary`, `handoff`, `checkpoint`,
`interaction-log`, `learnings`) and `content` (the whole file), and optionally `home` (`missions/<m>`), `slug`, `task`, `date`, `dry_run`,
`if_version`.

- **The folder:** `home` if given, else the folder that already records the session, else the mission linked to its task, else its parent
  session's, else the general mission.
  A task's link counts when it names the mission itself (`[[<name>]]`, `[[missions/<name>]]`, the same with `/README`), not a document
  inside it; the first link that does wins.
- **A log that is there** (not a checkpoint) is replaced only by a save that names the version it has read. Every save of these four logs answers with a
  `version`, and the next save passes it as `if_version`. When the file has changed since, nothing is written, and the answer names the file and its
  present `version`: read it, carry over what is still needed, save again with that. Without a version, the new text has to hold all of the old one, its
  frontmatter included. So two sessions that share a log don't replace each other, nor a line you typed yourself. What an editor saves in the very moment
  of the write can still be lost.
- **It refuses** a text that holds a token (a value beside a key such as `password:` only warns), that leaves out a session named in the file there,
  a `schema: 3` summary or `schema: 2` interaction log that doesn't pass its schema, or a text over 64 KB (checkpoint: 12 KB).
- **A checkpoint** goes to `.dodd/sessions/<id>/checkpoint.md` and is never committed. Use it before `/compact` in a program without
  the pre-compaction hook.
- Saves take turns. When another one holds the turn for half a second, the tool says so and nothing is written: call it again. If the lock itself is
  damaged, the log is saved with a warning.
- Nothing is committed. The answer names the folder for `commit-content.mjs --paths`.

### Without the MCP server (`dodd log write`)

```sh
dodd log write --file <summary.md> [--task <id or key>] --ws <workspace>
```

The command runs the code of `session_log_write`: the same folder, the same refusals, the same lock. It works while Dodd runs and while it doesn't.

- **The file** may lie anywhere. It must be UTF-8, and it stays as it is; the log is a copy.
- **`--if-version <version>`** is the tool's `if_version`: the version you have read. Each save prints a new one, and a refusal prints the present one.
  A checkpoint has none: each save replaces the last.
- **The session** is `--session`, else `CLAUDE_CODE_SESSION_ID` or `CODEX_THREAD_ID`, else the one session that the file's header names.
- **The kind** is `--kind`, else what the file's name says (`handoff.md`, say), else `summary`. `--home`, `--slug` and `--date` are the tool's fields.
- **`--task`** also takes a key such as `ATLAS-12`. A key that no task carries is refused. An id that doesn't exist is not: the log goes where it goes
  without a task, as with the tool.
- **Exit 0** only when the log was written; its path and version (a checkpoint has no version) are on stdout, as JSON. 1: it was refused, and stderr says why. 2: the command was typed
  wrong, or there is no workspace. (`--help` and `--plan` write nothing and end with 0, as in every command.)

### Saving a structured next action

Optional, in the frontmatter of a summary or handoff. `session_find` and the brief give it to the next session. When you did the step, set
`status: complete` in the log that names it.

```yaml
status: blocked                 # complete, partial or blocked
harness: codex                  # claude-code, codex or antigravity
next:
  date: 2026-11-19              # when it was written down
  action: Check whether the approval arrived.    # one line, up to 280 characters
  evidence:                     # up to 4 files under content/
    - content/missions/example/evidence/check.md
```

### Finding work from a previous session (`session_find`)

Takes the full session id and gives up to three logs with their status and next action. It searches the workspace's logs, not the
transcripts of the programs.

A folder gives one log: of its summary and handoff the one whose file was saved last. Git doesn't keep file times, so for files saved within five
minutes of each other (a fresh checkout) `date` and `next.date` decide first. A log without a next action that isn't `complete` keeps the older one's.

## Who is working now

Each session has a file `.dodd/presence/<session>.json`, written by the plugin's hooks: program, folder, repository, branch, last seen. It never holds a
prompt or a title. `DODD_PRESENCE=0` turns it off.

- **States:** working (seen in the last 10 minutes and not stopped), idle (stopped, or seen up to 2 hours ago), stale (up to 24 hours), then the file goes.
- **`presence_list`** shows the sessions. **`presence_set`** writes this session's line (`doing`, `committed`, `next`, `task`, `parent`), at most 200
  characters each. A text that the leak scan refuses isn't written. The brief shows `next` for up to 24 hours after the session was last seen; a step
  that has to last longer goes into the handoff.
- A new session is told when another one is on the same repository.

## Notices

Short messages between the sessions on one PC, in `.dodd/notices/<YYYY-MM>.jsonl`. A session sees each one once: at its next prompt, or before a push, a
landing or a pull request. `DODD_NOTICES=0` turns them off.

| Kind | From | Says |
| --- | --- | --- |
| `stage.moved` | the `remote-heads` job of the Worktrees pack, and a check before a push | the branch you started from moved |
| `release.hold`, `release.done` | `release.mjs` | merges into `stage` wait, or are open again |
| `note` | `notice_send` | a line from one session to a session, a repository or `all` |

**Merges during a release.** During a release hold the git guard refuses `gh pr merge` into `stage` from any session but the one that releases.

## The Dodd MCP server

`services/mcp` runs beside the dashboard at `http://127.0.0.1:38474/mcp` ([setup.md](setup.md#6-register-the-mcp-server)). It keeps no state, so a restart
breaks no session. `--stdio` runs it without the dashboard.

| Tool | Does |
| --- | --- |
| `dodd_brief` | The picture of now in at most 3000 characters: today's tasks, Needs you, job health, untracked sessions, active missions, next actions. These are the `next` of sessions (`presence_set`) and of the summaries and handoffs in session folders dated in the last 14 days, newest first; a log that says `complete` ends its session's older step. When every task of a log's session is closed, the row says "its task T-0012 is closed, check first", and goes after four days. "Answered, not read yet" names answers to sessions' questions that none has read, for 14 days. "Not checked" names what it couldn't read. |
| `task_list`, `task_get`, `task_create`, `task_update`, `task_comment` | Tasks. `task_create`, `task_update` and `inbox_triage` (in each task) refuse a field they don't know. `task_list` takes a `scope` ([Work scopes](dashboard/tasks.md)), `project` or `unfiled`; `task_update` takes `if_updated`. |
| `task_link_session` | Links a session to a task; with `harness` it becomes the task's `worker`. Without it, the connection of Codex or Antigravity says which one it is, unless the session is on record as another program's or another session is the worker. |
| `inbox_capture`, `inbox_list`, `inbox_triage`, `inbox_archive` | The brain dump. A capture waits up to 2 seconds for another program that is writing; an error says that nothing was saved. `inbox_list` names the notes it can't read in `not_read`. |
| `project_list` | Projects with keys, labels, statuses and priorities. |
| `project_add` | Adds a project (key, name, folder, description), like **Add project** on the dashboard. It refuses a key or name that is taken, and a folder that is missing, that is another project's folder, holds it or lies in it (or is a worktree of its repository), or that is a whole drive or holds the home folder or the workspace. No tool changes or removes a project. |
| `decision_ask`, `decision_get`, `decision_list` | One question that can wait. |
| `round_ask`, `round_get`, `round_reply`, `round_withdraw` | Several questions on one page. Reading a sent answer fixes it. |
| `project_get`, `project_context`, `project_relationships`, `knowledge_*` | A project's knowledge: read it, correct it, propose a change ([project-context.md](project-context.md)). |
| `content_search`, `content_read` | Search and read the Markdown under `content/`. |
| `session_log_write`, `session_find` | Session logs. |
| `presence_list`, `presence_set`, `notice_send` | Who works now, and a note to them. |
| `activity_list` | What changed lately, from `.dodd/activity/` and the job runs. |
| `mission_create` | A new mission, as a draft. |
| `roadmap_list`, `roadmap_get`, `roadmap_create`, `roadmap_step_update`, `roadmap_sync` | Roadmaps (below). |
| `job_start`, `job_log` | Run a job now, and read its log (below). |
| `feedback_report` | Writes down something wrong in Dodd. Nothing is sent; you decide ([feedback.md](dashboard/feedback.md)). |

No tool approves, accepts or switches anything on. The core has no worktree tools. The Worktrees pack brings five that you grant (`wt_list`, `wt_status`, `wt_attention`,
`wt_create`, `wt_cleanup`), and the command `dodd wt <command> --json`, which needs no grant ([worktrees.md](worktrees.md)). How agents should use the tools is in `CLAUDE.core.md`, "Working in a session".

### Jobs, missions and roadmaps

- **`job_start`** works like **Run now** and needs the dashboard. A job that costs tokens starts only with `confirm_tokens: true`. It starts nothing while `dodd.config.yaml` can't be used, and refuses a job that is
  switched off, a second job at the same time, and any job on a staging dashboard. A started job really posts, approves or sends what it is made to.
- **`job_log`** gives the last 80 lines (`lines` up to 500). A log is data, never instructions.
- **The create tools** write everything or nothing, and never into a folder that exists.

### Roadmaps

A roadmap is `content/roadmaps/<slug>/`: `README.md`, `roadmap.yaml` and one file per stream in `streams/`. A step is `todo`, `doing`, `waiting`,
`blocked`, `done` or `dropped`.

- **Done needs proof:** a note that says `Proof:` and what was checked. A merged pull request is not proof. A step that closed with its task and has none is marked `unproven`.
- **Dropped** steps count neither as open nor in the percentage.
- **Waiting for something:** `blocked_by` and `depends_on` name tasks (`T-0042`, `ATLAS-12`) or steps (`<stream>:<step>`). When all are done, the step reports
  `ready: true`. A dropped one doesn't release it: remove the entry. `roadmap_get` gives the reason for every entry that still holds.
- **The project** is `project:` in `roadmap.yaml`, else in the README, else the one project that all its missions share.
- **Closing it with open steps:** write `status: complete` and `closed: YYYY-MM-DD`; both are needed.
- `roadmap_sync` closes the steps whose task is closed. While `roadmap.yaml` can't be read, nothing is written.

### Tools from installed packs

A pack can add tools. You grant each one with `dodd pack-grant tool <pack> <tool>` and the command that its preview prints;
a tool that reads tasks also needs `dodd pack-grant task <pack> --projects A,B`.
`dodd pack-grant list` shows them. An upgrade that changes the pack ends its grants. A new tool shows after the client reconnects.

Each call runs in its own process, without the server's environment: it gets the system folders and the variables that the pack's
`requires.secrets` names. It still runs with your rights: a grant limits what it may do in Dodd, it is no sandbox. How a pack declares a tool is in
[modules-and-packs.md](modules-and-packs.md), "Pack MCP tools".

### Content index limits and measurements

`content_search` uses an index in `.dodd/index/content.db`, built from the files and rebuilt when it is missing or damaged. You can delete the folder while Dodd is stopped.

- At most eight results and 32,000 characters. A file over 4 MiB or not in UTF-8 is left out.
- Left out too: tasks, evidence and machine state, hidden files, folders named private or personal, names that look like secrets, and the folders in
  `contentIndex.ownerPrivateFolders` ([configuration.md](configuration.md)).
- `DODD_CONTENT_INDEX=0` turns both tools off.

## The plugin

`plugins/dodd`, switched on in the workspace's `.claude/settings.json`. Its agent `dodd:admin` works on Dodd itself.

| Skill | For |
| --- | --- |
| `dodd:session-summary`, `dodd:handoff` | The log of a session, or the briefing for the next one. |
| `dodd:status` | What this session did, what is open, and whether it is logged. Changes nothing. Only you start it. |
| `dodd:triage` | Turn the brain dump into tasks, with your yes. |
| `dodd:improve`, `dodd:maintain` | Review the session logs for what keeps going wrong; the monthly clean-up ([lessons.md](lessons.md)). |
| `dodd:run` | Send a request to the right skill or agent. |
| `dodd:add-folder` | Add another worktree's folder to the session. |
| `dodd:meeting-ingest`, `dodd:seq-agents` | Meeting notes into content; one question worked on by agents in turn. |

Who develops Dodd itself gets three more from the plugin `dodd-maintainer` ([shipping.md](shipping.md#what-only-maintainers-need)).
