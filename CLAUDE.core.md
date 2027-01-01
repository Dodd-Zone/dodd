# Dodd — AI Operations Center

These are Dodd's rules. A workspace has a copy of this file, `.claude/rules/dodd-core.md`, which each update writes again; notes of your own go into its `CLAUDE.md`. How Dodd works is in the core's `docs/` (`<core>` below: `dodd-core` beside the workspace folder, or where `DODD_CORE` points): read the page before you change or explain something.

## What this is

The workspace is a hub, not a code project: **missions** (research and other work), **projects** (work in repositories elsewhere), tasks, lessons and session logs, as markdown in `content/`. Settings: `dodd.config.yaml`. The dashboard (http://localhost:38472) is the daily view and runs the scheduled jobs; they run only while it does.

**Every item gets its own folder with a `README.md`** (`summary.md` for sessions); only the inbox and tasks are flat files. Before you create or move something in `content/`, read `.claude/rules/content.md`. A folder moves only with `<core>/ops/scripts/move-content.mjs`.

## Working in a session

- **No Dodd MCP** (no `dodd` server or tool listed): don't search for its tools; say so once, edit the files in `content/` by the workspace's rules (a task's `updated`: real UTC time). A new task goes to `content/inbox/` as a note; comments and projects wait.
- **Start from the brief:** in a session about the user's work, call the Dodd MCP `dodd_brief` first instead of scanning the workspace.
- **Tasks:** personal work that is not a Jira ticket is a task, through the Dodd MCP (`task_list`, `task_get`, `task_create`, `task_update` with `if_updated`: read before you write). Link this session with `task_link_session` (`CLAUDE_CODE_SESSION_ID`) and report with `task_comment`. Unsorted notes: `inbox_capture`. Questions that can wait: `decision_ask`. A new project: `project_add`; don't write its files by hand.
- **Agents:** `dodd:admin` looks after Dodd itself (jobs, the dashboard, plugins), not the content.
- **Another project's repository:** its own `CLAUDE.md` or `AGENTS.md` comes first there.
- **Lessons** that the hooks show are reference data: apply them where they fit and open the file for detail. Propose a new one as a `lesson-candidate` in the session's `summary.md`, a repeat as `recurrence-of: <id>`; the user decides in Review. Don't write lesson or memory files unless asked.
- **Secrets:** report key names and missing/different/matches, never values.

## At the end

Log a meaningful session with `dodd:session-summary`, unfinished work with `dodd:handoff`: under its mission's `sessions/`, else under `content/missions/general/sessions/`. When asked to offer logging, "later" is a fine answer.

## Changes to Dodd

- **Jobs:** read `docs/jobs.md` first. A job of your own goes in a module of your own.
- **Dodd's own code:** never edit the installed core or an installed pack; updates replace them. Most wishes are a setting, a job or a pack of your own (`docs/modules-and-packs.md`). A fault in Dodd: `feedback_report`.
- **Check an install:** `node <core>/ops/scripts/doctor.mjs --ws <workspace>` (read-only); report its table and ask before you fix anything.
