# Codex

`codex-sync` (`dodd sync codex`) gives Codex the same rules, tools and hooks as Claude Code. It needs Node and the `codex` CLI, commits nothing, and leaves
everything in Codex's own files that isn't Dodd's. With the [agent-integration](agent-integration.md) pack, the pack does the work; the flags are the same, and
`--uninstall` comes on top.

```bash
node <core>/ops/scripts/codex-sync.mjs --ws <workspace> --dry-run   # what would change, as diffs
node <core>/ops/scripts/codex-sync.mjs --ws <workspace>             # change it; a second run writes nothing
node <core>/ops/scripts/codex-sync.mjs --ws <workspace> --check     # exit 0 all right, 1 differs or failed, 2 cannot check (no codex)
```

Then start Codex, run `/hooks` and **trust the Dodd hooks**: Codex runs none of them before that. Commit `AGENTS.md` in the workspace.

| Piece (`--only <piece>`) | What it writes |
| --- | --- |
| `mcp` | `[mcp_servers.dodd]` in `config.toml`: `http://127.0.0.1:38474/mcp/codex`, or with `--stdio` a command. It edits only that table's lines, and shows only that table. A server written inline or with dotted keys is refused: remove it first. |
| `agents-md` | `<workspace>/AGENTS.md`, below. |
| `hooks` | The Dodd hooks in `hooks.json`, below. Your own hooks stay. |
| `attach` | Only with `--attach`: Dodd in every folder ([attach.md](attach.md)). `--detach` takes it out. |

- **Home:** `--codex-home`, else `CODEX_HOME`, else `~/.codex`. A desktop app or a connector can use another home than your terminal: check the home that the running agent has.
  A right file does not prove that a running agent has loaded it; let it call `dodd_brief`.
- **Program:** `codex` on `PATH`, or `DODD_CODEX_BIN`. Without it each piece is skipped.
- `hooks` writes the path of the core it runs from: from a development checkout run only `--only attach`. On a staging workspace `mcp` is skipped.
- `dodd doctor` has a Codex section; each row that isn't right names the command. Its rows are never failures.

## AGENTS.md

Codex knows no `@import`, so `codex-sync` writes one file: a header with hashes, `Codex.core.md`, then Dodd's rules (`.claude/rules/dodd-core.md`), then the workspace's `CLAUDE.md` with each import put in its place (at
most 5 levels; a cycle or a missing file is a failure), then `CLAUDE.attach.md` when the workspace has one.

**Edit the sources, never `AGENTS.md`,** and run the sync again. `--check` says `stale`, `hand-edited` or `missing`. An `AGENTS.md` without the header is never
overwritten: move it away first.

**The size limit.** Codex reads `project_doc_max_bytes` (32 KiB unless set) and drops the rest without a word. Over the limit, the sync refuses to write and lists the bytes of
each source. The cure is shorter instructions. `--raise-cap [bytes]` raises the limit in `config.toml` instead. Only the top level of that file is read, not a profile.

## The hooks

Each handler runs `node <core>/plugins/dodd/hooks/codex-hook.mjs <mode> --ws <workspace>`, which drives the same hooks as in Claude Code ([lessons.md](lessons.md#the-hooks)).

| Event | Mode | Limit | What it does |
| --- | --- | --- | --- |
| SessionStart | `session-start` | 10 s | Lessons that always apply, the session's id, other live sessions in the repository, that the dashboard is off when it is; after a compaction, the name of the checkpoint |
| UserPromptSubmit | `prompt` | 10 s | Lessons for the prompt, notices, model advice |
| PreToolUse | `tool` | 15 s | Shell, `apply_patch` and MCP tools: the git guard, then lessons and guards |
| PreCompact | `precompact` | 10 s | Session facts |
| PostCompact | `postcompact` | 10 s | The checkpoint |
| Stop | `stop` | 10 s | Session facts, and the reminder to log; not for a subagent |
| Stop | `verify` | 600 s | The checks of changed worktrees (Worktrees pack); without the pack, nothing |

- **Codex hooks can't ask.** What asks you in Claude Code is refused in Codex, with the reason and the exact command, so that you can run it yourself.
- **They fail open:** the adapter always ends with 0, and an event that runs out of time lets the call through.
- **Trust** holds for one definition at one place in the file. A new core path or workspace asks again; an update of the core at the same path does not. `codex-sync` never trusts for you.
- **Its own file, not the plugin:** `plugins/dodd/hooks/hooks.json` is Claude Code's. Codex refuses it (`unknown field modules`); that message is harmless.
- **The checkpoint is often facts only,** because Codex encrypts its own summary. In a long session, save decisions yourself before `/compact` with `session_log_write` (`kind: "checkpoint"`), or without the tools with `dodd log write --kind checkpoint --file <file>`.
- **Switches:** `DODD_CHECKPOINT=0`, `DODD_LESSONS=0`, `DODD_LESSONS_TOOL=0`, `DODD_GIT_GUARD=0`, `DODD_OUTWARD_GUARD=0`, `DODD_VERIFY_ON_STOP=0`. What each turns off: [the table](lessons.md#the-hooks).

### Checking the real payloads

The adapter writes the names and types of the fields (never the values) of each mode's first payload to `<workspace>/.dodd/codex/hook-payloads.json`. Look there after
a Codex update, when a hook does nothing.

## What is not done yet

- Codex sends no session end or subagent events to Dodd: the facts come from Stop and PreCompact.
- Dodd's own skills and agents are not installed in Codex: `--only skills` and `--only agents` say "not built yet".
