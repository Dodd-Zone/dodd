# Using Antigravity in a Dodd workspace

Dodd was built around Claude Code first, then OpenAI Codex. Most of a workspace
is already agent-neutral: `content/` is plain markdown, the dashboard and
scheduler are a standalone Next.js server, and the Dodd MCP server runs as a
shared Streamable HTTP daemon (`http://127.0.0.1:38474/mcp/antigravity`)
managed by the prod dashboard (with `--stdio` as an opt-in fallback).

What differs in Google Antigravity is where customizations live
(`~/.gemini/config/plugins/dodd/`), the hook stdin/stdout contract, and where
session transcripts are stored (`~/.gemini/antigravity/brain/<id>/`).

`ops/scripts/agy-sync.mjs` sets up Antigravity for a workspace and keeps it in
sync from the files you already maintain for Claude Code and Codex. From 0.52 the
agent-integration pack runs it when installed, with the same flags, plus `--uninstall`
([agent-integration.md](agent-integration.md)).

## Setup

Run a dry run first, then the sync:

```bash
node <core>/ops/scripts/agy-sync.mjs --ws <workspace> --dry-run
node <core>/ops/scripts/agy-sync.mjs --ws <workspace>
```

Check it afterwards (or through `doctor.mjs`, which runs this check and reports
an `Antigravity` section):

```bash
node <core>/ops/scripts/agy-sync.mjs --ws <workspace> --check
node <core>/ops/scripts/doctor.mjs --ws <workspace>
```

Options:

| Flag | What it does |
| --- | --- |
| `--ws <dir>` | The workspace folder (defaults to `DODD_HOME`, then `../dodd`). |
| `--check` | Read-only: exits `0` when both pieces are in sync, `1` on drift, `2` on bad arguments. |
| `--dry-run` | Prints what a sync would write, and changes nothing. |
| `--json` | Machine-readable report (used by `doctor.mjs`). |
| `--only plugin,agents-md` | Run one piece only (`--only plugin` or `--only agents-md`). |
| `--agy-home <dir>` | Select the Antigravity home. Without this flag, the order is `AGY_HOME`, `ANTIGRAVITY_HOME`, `GEMINI_HOME`, then `~/.gemini`. |
| `--core <dir>` | Override the core path written into `hooks.json` (and legacy `--stdio` `mcp_config.json`). |
| `--stdio` | Register the legacy per-session stdio launcher in `mcp_config.json` instead of HTTP. |
| `--mcp-port <port>` | Override the Streamable HTTP port in `mcp_config.json` (default `38474`). |

T3 Code can launch Antigravity with an isolated `GEMINI_HOME`. If you run
diagnostics from outside that provider, use its configured value explicitly.
Both commands below are read-only and report the home they checked.

```bash
node <core>/ops/scripts/agy-sync.mjs --ws <workspace> --only plugin --agy-home "<provider-home>" --check
node <core>/ops/scripts/doctor.mjs --ws <workspace> --agy-home "<provider-home>"
```

If the plugin is missing or out of date, drop `--check` from the first command
to sync the same provider home.

## What `agy-sync` writes

### 1. The `dodd` plugin (`~/.gemini/config/plugins/dodd/`)

`agy-sync` writes a native Antigravity plugin bundle:

- `plugin.json`: plugin manifest (`dodd`).
- `mcp_config.json`: registers the shared `dodd` Streamable HTTP endpoint (`http://127.0.0.1:38474/mcp/antigravity`) by default, or the legacy stdio `<core>/services/mcp/bin/dodd-mcp.mjs` launcher with `--stdio`.
- `hooks.json`: wires `SessionStart`, `PreInvocation`, `PostInvocation`, `PreToolUse` and `Stop` to `<core>/plugins/dodd/hooks/agy-hook.mjs`.
- `skills/<skill>/SKILL.md`: every skill from `<core>/plugins/dodd/skills/` and any installed pack's `plugins/*/skills/`.
- `agents/admin.md`: the `dodd-admin` subagent with Antigravity subagent frontmatter (`tools: [read_file, edit_file, write_file, run_command, manage_task, search_web]`).
- `rules/content.md`: path-scoped content rule (`trigger: glob`, `globs: "**/content/**"`) generated from `<workspace>/.claude/rules/content.md`.

### 2. `<workspace>/AGENTS.md`

Antigravity automatically loads `AGENTS.md` from the workspace root and
subdirectories (`content/AGENTS.md`). `agy-sync` uses the same flattener as
`codex-sync` (`ops/scripts/lib/codex-agents-md.mjs`) so both tools produce the
exact same `<workspace>/AGENTS.md` byte-for-byte, and checks it against
Antigravity's 24,000-byte per-rule-file cap.

Edit `CLAUDE.md` and the files it imports, never `AGENTS.md`, then rerun
`agy-sync.mjs` (or `codex-sync.mjs`).

## Hooks (`plugins/dodd/hooks/agy-hook.mjs`)

Antigravity uses camelCase stdin payloads (`conversationId`, `workspacePaths`,
`transcriptPath`, `lastUserInput`, `toolCall`, `continuationActive`) and its own
stdout schema. `agy-hook.mjs` adapts these to Dodd's hook pipeline:

- **`SessionStart`**: injects `session_id: <conversationId> with harness: antigravity` (the key a session log records) and the
  `always` lesson set via `injectSteps`, and records the session in
  `.dodd/presence/<conversationId>.json` with `harness: "antigravity"`.
- **`PreInvocation`**: strips `<USER_REQUEST>` wrappers from `lastUserInput` and
  injects prompt-matched lessons, unread repo notices, and `model-advisor.mjs`
  advice (reading `<USER_SETTINGS_CHANGE>` from the raw `lastUserInput`) via
  `injectSteps`.
- **`PreToolUse`**: maps Antigravity tool names (`run_command` to `Bash`,
  `edit_file` to `Edit`, `write_file` to `Write`, `call_mcp_tool` to
  `mcp__<server>__<tool>`) and runs the git checks and guard lessons in the adapter process, returning
  `{ decision: "deny" | "ask", reason }` when gated.
- **`Stop`**: runs `verify-hook.mjs` (with the Worktrees pack installed,
  `dodd wt hook-stop`: `verify --quick --if-changed` on any worktree linked to the
  session; nothing without the pack) and the session-log reminder once a
  session has made 20+ tool calls without a session log, returning
  `{ decision: "continue", reason }`.
  The session-log reminder is skipped when `T3CODE_THREAD_ID` starts with
  `thread:delegated-task:`. Worktree verification and the opt-in self-check still run.
  The `Stop` hook also appends the session facts (`.dodd/sessions/<id>/facts.jsonl`,
  docs/lessons.md "Session facts").
- **`PostInvocation`**: Antigravity has no compaction event, so a true save before
  compaction is not possible. Instead, after model calls, at most every 10 minutes
  and only when the transcript grew, it appends the session facts and refreshes the
  local checkpoint (`.dodd/sessions/<id>/checkpoint.md`). That checkpoint holds
  the files edited, task ids, PRs and branch read from the transcript; there is no
  summary, because Antigravity gives none. For the decisions themselves, save a
  checkpoint with the `session_log_write` MCP tool (`kind: "checkpoint"`) before a
  long session's context fills up. Nothing is output to Antigravity, it always exits 0
  and stops itself after 3 s, so a model call is never held up;
  `DODD_CHECKPOINT=0` turns it off.

## Sessions on the dashboard

Activity > Sessions does not list Antigravity's sessions, and says so when an old
`/sessions/antigravity` address leads there. Activity > Feed shows when one started. The transcripts are in
`~/.gemini/antigravity/brain/` (or `$AGY_HOME/antigravity/brain/`), one
`<id>/.system_generated/logs/transcript.jsonl` for each session.
`apps/control-plane/scripts/agy-sessions.cjs` reads them with the
same list, deep search (`--filter`), project filter (`--project`) and detail
(`--detail`) modes as the Claude Code and Codex readers.
