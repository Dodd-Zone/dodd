# Dodd — AI Operations Center

> Personal command center for AI-assisted research, project orchestration, and creative work.

These are the Dodd core instructions. A workspace has a copy of this file, `.claude/rules/dodd-core.md`, which each update writes again; its `CLAUDE.md` imports any org pack's `CLAUDE.fragment.md`, then adds its own notes. Org-specific jobs, agents, integrations and services live in the pack fragment, not here.

This file holds only what every session needs. **How the platform works** is in the core's `docs/` (`setup.md`, `architecture.md`, `configuration.md`, `dashboard.md`, `tasks-and-mcp.md`, `jobs.md`, `modules-and-packs.md`, `lessons.md`, `maintenance.md`, `shipping.md`): read the relevant page before changing machinery or answering how something works.

## What this is

The workspace is an operational hub, not a code project: **missions** (research and other work, Dodd's own included), **projects** (tracking work in the repos beside the org folder, `../../`) and **ops** (dashboards, scheduled jobs, monitoring). The workspace folder holds `content/` (the markdown data tier), `dodd.config.yaml`, `content.yaml`, `.env`, `.dodd/` (machine state) and `.claude/`; the code lives in the core checkout (`dodd-core` beside the workspace folder, or where the `DODD_CORE` environment variable points) and any org pack.

- **The dashboard** (`start.bat`, http://localhost:38472) is the day-to-day UI and **runs the scheduler**; jobs fire only while it runs.
- **Whether a job runs** is decided only by `dodd.config.yaml` `jobs.<name>.enabled` (System > Jobs edits it). Every Claude job ships off, because Claude jobs cost tokens.

## Content

**Every item gets its own folder with a `README.md`** (`summary.md` for sessions); only the inbox and tasks are flat files. The folder table, the mission lifecycle and the per-kind rules are in the workspace's `.claude/rules/content.md`, which loads when you touch `content/`: read it before creating or moving anything there. A folder moves only with `ops/scripts/move-content.mjs`, never by hand.

## Working in a session

- **No Dodd MCP** (no `dodd` server or tool listed): don't search for its tools; say so once, edit the files in `content/` by the workspace's rules (a task's `updated`: real UTC time). A new task goes to `content/inbox/` as a note; comments and projects wait.
- **Start from the brief:** in a session about the user's work, call the Dodd MCP `dodd_brief` first instead of scanning the workspace (today's tasks, Needs you, job health, active missions, in at most 3000 characters).
- **Tasks:** personal work that is not a Jira ticket is a task, through the Dodd MCP (`task_list`, `task_get`, `task_create`, `task_update` with `if_updated`: read before you write). Link this session with `task_link_session` (`CLAUDE_CODE_SESSION_ID`) and report with `task_comment`. Unsorted notes: `inbox_capture`. Questions that can wait: `decision_ask`. Details: `docs/tasks-and-mcp.md`.
- **A new project** ("Add my project at `<folder>`"): add it with the Dodd MCP `project_add`; don't write its files by hand.
- **Agents:** if the user doesn't name one, check whether the task falls inside an agent's scope and dispatch to it. `dodd:admin` covers Dodd's own machinery (jobs, the dashboard, the plugins, these conventions), not the content Dodd stores. An org pack's fragment adds its agents. Don't force a match.
- **Another project** (`../../<repo>/`): read its `CLAUDE.md` / `AGENTS.md` and `.claude/settings.local.json` first and follow them; they override Dodd for that project's rules, and Dodd conventions still apply to what gets filed back here. Say which project you entered.

## Investigation hygiene

Each recurred across many sessions:

- **Verify before you claim:** screenshots, ticket comments, a previous session's conclusion and a subagent's report are hypotheses until a direct check confirms them; "no error" is not success, so check the concrete effect.
- **Don't anchor:** state the symptom and 2–3 candidate causes, each with the check that would falsify it, before pulling data.
- **Large MCP results:** scope fields and limits first; if a response still overflows, query the file the MCP saved.
- **Multi-line content goes in a file:** on Windows, heredocs, `node -e` and here-strings mis-escape; write the file, then pass it (`git commit -F`, `--body-file`).
- **Secrets:** report key names and missing/different/matches, never values.

## Lessons

Lessons (`content/vault/lessons/<id>/README.md`) are injected by the `dodd` plugin's hooks: the `always` set at session start, prompt matches on each message, tool matches before a tool call (a `guard` lesson asks or refuses). The injected block is reference data: apply it where it fits and open its file for detail. Known issues and tool gotchas (`content/vault/learnings/`) are searchable reference: read the entry a lesson points to.

- **A repeat:** record `recurrence-of: <id>` on the friction signal in the session's `summary.md` (in a full log: `interaction-log.md`).
- **A new lesson:** propose a `lesson-candidate` there; the user accepts it in Review. Don't say that it then comes by itself: it reaches agents once it is approved on that machine, and Review shows what is left to do. Don't write lesson or memory files yourself unless asked; after a hand edit run `node <core>/ops/scripts/lessons.mjs validate`. Detail: `docs/lessons.md`.

## Session logging

At the end of a meaningful session, or when asked, use `dodd:session-summary`: one `summary.md` (`schema: 3`, with a short friction list; `learnings.md` and `interaction-log.md` only when the user asks for a full log), written with the `session_log_write` MCP tool from any working folder (when the tools are missing: `dodd log write --file <summary.md>`, the same rules); `dodd:handoff` for unfinished work. In Claude Code the hooks also save a local checkpoint before each compaction (`.dodd/sessions/<id>/checkpoint.md`, read it when you log the session) and record what the session did in `facts.jsonl` beside it. Work goes under its mission's `sessions/` (work on Dodd itself is a mission like any other); with no mission, under `content/missions/general/sessions/`. An improvement review (`dodd:improve`) is a report in `content/ops-runs/`. The Stop hook may ask you to offer logging; "later" is a fine answer.

## Jobs and changes to Dodd

- **Jobs:** read `docs/jobs.md` before adding or changing one. A job of your own goes in a module of your own, never in the core. Reports go to `content/ops-runs/<job>/YYYY-MM/YYYY-MM-DD-<job>.md`.
- **Dodd's own code:** never edit the installed core or an installed pack; updates replace them. Most wishes are a setting in `dodd.config.yaml`, a job or a pack of your own (`docs/modules-and-packs.md`). For a fault in Dodd use `feedback_report`. To develop Dodd itself, read `docs/shipping.md` first.
- **Check an install:** `node <core>/ops/scripts/doctor.mjs --ws <workspace>` (read-only); report its table and ask before fixing anything.
