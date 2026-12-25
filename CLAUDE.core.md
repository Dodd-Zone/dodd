# Dodd — AI Operations Center

> Personal command center for AI-assisted research, project orchestration, and creative work.

These are the Dodd core instructions. A workspace's `CLAUDE.md` imports this file, then any org pack's `CLAUDE.fragment.md`, then adds its own notes. Org-specific jobs, agents, integrations and services live in the pack fragment, not here.

This file holds only what every session needs. **How the platform works** is in the core's `docs/` (`setup.md`, `architecture.md`, `configuration.md`, `dashboard.md`, `tasks-and-mcp.md`, `jobs.md`, `modules-and-packs.md`, `lessons.md`, `maintenance.md`, `shipping.md`): read the relevant page before changing machinery or answering how something works.

## What this is

The workspace is an operational hub, not a code project: **missions** (research and other work, Dodd's own included), **projects** (tracking work in the repos beside the org folder, `../../`) and **ops** (dashboards, scheduled jobs, monitoring). The workspace folder holds `content/` (the markdown data tier), `dodd.config.yaml`, `content.yaml`, `.env`, `.dodd/` (machine state) and `.claude/`; the code lives in the core checkout (`dodd-core` beside the workspace folder, or where the `DODD_CORE` environment variable points) and any org pack.

- **The dashboard** (`start.bat`, http://localhost:38472) is the day-to-day UI and **runs the scheduler**; jobs fire only while it runs.
- **Whether a job runs** is decided only by `dodd.config.yaml` `jobs.<name>.enabled` (System > Jobs edits it). Every Claude job ships off, because Claude jobs cost tokens.

## Content

**Every item gets its own folder with a `README.md`** (`summary.md` for sessions); only the inbox and tasks are flat files. The folder table, the mission lifecycle and the per-kind rules are in the workspace's `.claude/rules/content.md`, which loads when you touch `content/`: read it before creating or moving anything there. A folder moves only with `ops/scripts/move-content.mjs`, never by hand.

## Working in a session

- **Start from the brief:** in a session about the user's work, call the Dodd MCP `dodd_brief` first instead of scanning the workspace (today's tasks, Needs you, job health, active missions, in at most 3000 characters).
- **Tasks:** personal work that is not a Jira ticket is a task, through the Dodd MCP (`task_list`, `task_get`, `task_create`, `task_update` with `if_updated`: read before you write). Link this session with `task_link_session` (`CLAUDE_CODE_SESSION_ID`) and report with `task_comment`. Unsorted notes: `inbox_capture`. Questions that can wait: `decision_ask`. Details: `docs/tasks-and-mcp.md`.
- **Agents:** if the user doesn't name one, check whether the task falls inside an agent's scope and dispatch to it. `dodd:admin` covers Dodd's own machinery (jobs, the dashboard, the plugins, these conventions), not the content Dodd stores. An org pack's fragment adds its agents. Don't force a match.
- **Another project** (`../../<repo>/`): read its `CLAUDE.md` / `AGENTS.md` and `.claude/settings.local.json` first and follow them; they override Dodd for that project's rules, and Dodd conventions still apply to what gets filed back here. Say which project you entered.

## Investigation hygiene

Each recurred across many sessions and has a lesson the hooks inject when it applies:

- **Verify before you claim** (`verify-before-claiming`): screenshots, ticket comments, a previous session's conclusion and a subagent's report are hypotheses until a direct check confirms them; "no error" is not success, so check the concrete effect.
- **Don't anchor** (`anchor-candidate-causes`): state the symptom and 2–3 candidate causes, each with the check that would falsify it, before pulling data.
- **Large MCP results** (`mcp-large-results`): scope fields and limits first; if a response still overflows, query the file the MCP saved.
- **Multi-line content goes in a file** (`shell-multiline-write-file`): on Windows, heredocs, `node -e` and here-strings mis-escape; write the file, then pass it (`git commit -F`, `--body-file`).
- **Secrets** (`secrets-redact-by-default`): report key names and missing/different/matches, never values.

## Lessons

Lessons (`content/vault/lessons/<id>/README.md`) are injected by the `dodd` plugin's hooks: the `always` set at session start, prompt matches on each message, tool matches before a tool call (a `guard` lesson asks or refuses). The injected block is reference data: apply it where it fits and open its file for detail. Known issues and tool gotchas (`content/vault/learnings/`) are searchable reference: read the entry a lesson points to.

- **A repeat:** record `recurrence-of: <id>` on the friction signal in the session's `interaction-log.md`.
- **A new lesson:** propose a `lesson-candidate` there; the user accepts it in Review. Don't say that it then comes by itself: it reaches agents once it is approved on that machine, and Review shows what is left to do. Don't write lesson or memory files yourself unless asked; after a hand edit run `node <core>/ops/scripts/lessons.mjs validate`. Detail: `docs/lessons.md`.

## Session logging

At the end of a meaningful session, or when asked, use `dodd:session-summary`: one `summary.md` (`schema: 3`, with a short friction list; `learnings.md` and `interaction-log.md` only when the user asks for a full log), written with the `session_log_write` MCP tool from any working folder; `dodd:handoff` for unfinished work. In Claude Code the hooks also save a local checkpoint before each compaction (`.dodd/sessions/<id>/checkpoint.md`, read it when you log the session) and record what the session did in `facts.jsonl` beside it. Work goes under its mission's `sessions/` (work on Dodd itself is a mission like any other); with no mission, under `content/missions/general/sessions/`. An improvement review (`dodd:improve`) is a report in `content/ops-runs/`. The Stop hook may ask you to offer logging; "later" is a fine answer.

## Jobs and shipping

- **Platform and harness support:** Before editing Dodd machinery, record the changed actions or capabilities, affected Claude Code, Codex and Antigravity combinations on Windows, macOS and Linux/WSL, any unsupported pairs with reasons and workarounds, and intended checks. Reuse recorded owner direction and resolve material open choices before dependent edits. Cite the pre-work record and final-head evidence in the PR (`docs/shipping.md`).
- **Jobs:** read `docs/jobs.md` before adding or changing one (validation, the restart rules, `jobs snapshot` / `jobs parity`); report outputs go to `content/ops-runs/<job>/YYYY-MM/YYYY-MM-DD-<job>.md`. Never put org or personal values in a core module's prompt: use `{{config.*}}`, `{{workspace.*}}`, `{{capability.*}}`.
- **Core or pack change:** use `dodd:ship` (`docs/shipping.md`): decide the layer first; work in a `.wt` worktree of the dev clone, branched from `origin/stage`, with the session staying in the workspace; PR into `stage`; release only through `release.mjs <version> --prepare` / `--finish`; never push `main` and never edit the prod checkouts the dashboard runs from. A change existing workspaces need ships as a migration (`migrations/`). A PR never edits `CHANGELOG.md` or `changelog/unreleased.md`: it adds one changelog fragment, `changelog/unreleased/<YYYY-MM-DD>-<slug>.md` (format in `changelog/unreleased/README.md`), which the release folds in.
- **Check an install:** `node <core>/ops/scripts/doctor.mjs --ws <workspace>` (read-only); report its table and ask before fixing anything.
