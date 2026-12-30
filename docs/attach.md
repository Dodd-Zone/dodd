# Attach: Dodd in every folder

An agent that you start in another repository doesn't read the workspace's rules or skills. **Attach** puts what each session needs into the agent's own home, so it can reach Dodd from any
folder. It is optional.

```bash
dodd sync claude-code --attach   # shows the change and asks
dodd sync codex --attach         # writes at once; look first with --dry-run
dodd sync antigravity            # writes at once; no attach needed
```

Run the line for each agent you use, once, and start a new session. In Codex, type `/hooks` and trust the Dodd hooks, otherwise none of them runs. Claude Code installs the plugin at its next start.

## What works in any folder

| | Claude Code | Codex | Antigravity |
| --- | --- | --- | --- |
| MCP tools: tasks, notes, projects, session logs | after the sync | after the sync | after the sync |
| Hooks: lessons, checks, checkpoints | with attach | after the sync, once you trust them | after the sync |
| Dodd's skills, such as `dodd:handoff` and `dodd:session-summary` | with attach | no; ask for a handoff, and the agent writes it with `session_log_write` (or `dodd log write`) | after the sync |
| The workspace's own skills | with attach, once approved; in `~/.claude` also add `--skill-links on` | with attach, once approved; in `~/.codex` also add `--skill-links on` | no |

Connecting an agent in setup runs the plain sync. The `dodd` command works in every folder without one, after `npm install -g @dodd-zone/dodd`.

- **Dodd has to run:** the MCP server belongs to it. `dodd start --background` keeps it running without a terminal. With `--stdio`, each session starts a server of its own.
- **One profile, one computer:** a second Claude Code or Codex home needs its own sync (`--claude-config-dir`, `--codex-home`; for Antigravity `--agy-home`). The address of the MCP server works only on the same computer.
- **A folder isn't a project yet:** the tools work in it, but Dodd knows nothing about it until you or an agent add it.

## The attach part alone

```bash
# Claude Code (home: --claude-config-dir, else CLAUDE_CONFIG_DIR, else ~/.claude)
node <core>/ops/scripts/claude-sync.mjs --ws <workspace> --only attach --dry-run

# Codex (home: --codex-home, else CODEX_HOME, else ~/.codex)
node <core>/ops/scripts/codex-sync.mjs --ws <workspace> --only attach --dry-run
```

Without `--dry-run` it writes. `--check` exits 1 when something differs. `--detach` takes out exactly what attach put in, and puts back a value of your own that attach had replaced. Once a home is attached, an ordinary sync keeps it current.
Antigravity needs no attach: its plugin already works in every folder.

| Text | Who reads it |
| --- | --- |
| **A short text by Dodd:** where the workspace is, how to use the tools, how to log a session | every session of the home |
| **`<workspace>/CLAUDE.attach.md`**, yours, optional | every session of the home, also in the workspace |
| `CLAUDE.md`, `.claude/rules/` with Dodd's rules | only sessions in the workspace |

## What it writes

| | Claude Code | Codex |
| --- | --- | --- |
| Text | A block at the top of `CLAUDE.md`, between `dodd:attach` marks. It imports `CLAUDE.attach.md`: an edit works at once. Created that file after attaching? Sync again | The same block in `AGENTS.md`, with the text put in: after an edit, sync again |
| Settings | `env`, enabled plugins and marketplaces of the workspace's `.claude/settings.json`, and `DODD_HOME` | `[shell_environment_policy.set]` of the workspace's `.codex/config.toml` |
| Skills | Links to the approved copies of `.claude/skills` ([activation.md](activation.md#delivery)) | The same for `.agents/skills`, except one that `~/.agents/skills` has |

- What is outside the block, and every other key, stays. Edits inside the block are replaced.
- `<home>/dodd-attach.json` records what it wrote. A key you changed by hand, a folder or a link that points elsewhere stays.
- `<home>/dodd-attach-before.json` keeps your own earlier values under those keys. A home attached before this file existed has none: there the key is removed.
- It enables plugins and doesn't install them; Claude Code does that at the next start.
- Links are folder junctions on Windows, and symbolic links elsewhere. A settings file that is itself a link stays one.
- It writes no core path, so it may run from a development checkout. The other parts of a sync do: run only `--only attach` from there.

**Profile homes.** If a tool gives an agent a home of its own and copies the standard one into it, attach each profile home. In a standard home (`~/.claude`, `~/.codex`) skill links are off, because
such a tool may refuse them; `--skill-links on` or `off` decides it, and is remembered.
