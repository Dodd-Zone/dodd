# Antigravity

`agy-sync` gives Google Antigravity the same rules, tools, skills and hooks as Claude Code. With the [agent-integration](agent-integration.md) pack, the pack does the
work; the flags are the same, and `--uninstall` comes on top.

```bash
node <core>/ops/scripts/agy-sync.mjs --ws <workspace> --dry-run   # what it would write
node <core>/ops/scripts/agy-sync.mjs --ws <workspace>             # write it
node <core>/ops/scripts/agy-sync.mjs --ws <workspace> --check     # exit 0 all right, 1 differs, 2 bad arguments
```

| Flag | What it does |
| --- | --- |
| `--ws <folder>` | The workspace; else `DODD_HOME`, else `../dodd` |
| `--only plugin` / `agents-md` | One part only |
| `--agy-home <folder>` | Antigravity's home; else `AGY_HOME`, `ANTIGRAVITY_HOME`, `GEMINI_HOME`, else `~/.gemini`. A program that starts Antigravity can give it a home of its own: name that one |
| `--stdio` | A server started per session, in place of the shared one at port 38474 (`--mcp-port`) |
| `--core <folder>`, `--json` | Another core path in the hooks; output for programs |

## What it writes

- **`<home>/config/plugins/dodd/`:** the plugin, with the MCP address (`http://127.0.0.1:38474/mcp/antigravity`), the hooks, every skill of the core and of the installed packs
  (those for developing Dodd only [where they are switched on](shipping.md#what-only-maintainers-need)), the
  `dodd-admin` agent, and the rule for `content/`.
- **`<workspace>/AGENTS.md`:** the same file, byte for byte, as [codex-sync](codex.md#agentsmd) writes. Edit `CLAUDE.md` and its imports, never `AGENTS.md`. Antigravity reads at most 24,000 bytes
  per rule file; the sync checks that.

## The hooks

`plugins/dodd/hooks/agy-hook.mjs` translates Antigravity's events for Dodd's [hooks](lessons.md#the-hooks).

| Event | What it does |
| --- | --- |
| SessionStart | Lessons that always apply, the session's id, and that the dashboard is off when it is |
| PreInvocation | Lessons for the prompt, notices, model advice |
| PreToolUse | The git guard and guard lessons; it can refuse or ask |
| PostInvocation | At most every 10 minutes: session facts and a checkpoint. Stops itself after 3 s |
| Stop | The checks of changed worktrees (Worktrees pack), session facts, and after 20 tool calls without a log the reminder to log; no reminder for a delegated T3 Code thread |

**Antigravity has no compaction event and gives no summary.** The checkpoint holds files, tasks, PRs and the branch only: save decisions yourself in a long session
with `session_log_write` (`kind: "checkpoint"`), or without the tools with `dodd log write --kind checkpoint --session <id> --file <file>`. `DODD_CHECKPOINT=0` turns facts and checkpoint off.

**Sessions:** the Sessions page does not list Antigravity's; the Feed shows when one started. `apps/control-plane/scripts/agy-sessions.cjs` reads the transcripts in
`<home>/antigravity/brain/`.
