# Codex

A Codex session in a Dodd workspace should know the same conventions and have the
same Dodd MCP tools as a Claude Code session. `codex-sync` (also called
`dodd codex sync`) sets that up and checks it. From 0.52 the agent-integration pack runs it when
installed, with the same flags, plus `--uninstall` ([agent-integration.md](agent-integration.md)):

```
node <core>/ops/scripts/codex-sync.mjs --ws <workspace> [--check | --dry-run] [--json]
     [--only mcp|agents-md|hooks|attach] [--stdio | --transport http|stdio]
     [--mcp-port <port>] [--raise-cap [bytes]] [--codex-home <dir>] [--core <dir>]
     [--attach | --detach] [--skill-links auto|on|off]
```

It needs only Node and the `codex` CLI. It never commits anything.

## What it does today

Four pieces; `attach` is opt-in. Skills and agents come in later releases ("What
is not done yet", below).

| Piece | What it makes match |
| --- | --- |
| `mcp` | `[mcp_servers.dodd]` in `<codex home>/config.toml`: by default writes `url = "http://127.0.0.1:38474/mcp/codex"` (or, with `--stdio`, `command = "node"`, `args = ["<core>/services/mcp/bin/dodd-mcp.mjs"]`, and `[mcp_servers.dodd.env] DODD_HOME = "<workspace>"`), `startup_timeout_sec = 30` and `tool_timeout_sec = 600`. Migrating from stdio to HTTP drops legacy `command`, `args`, and `[mcp_servers.dodd.env]` while keeping larger timeouts and unmanaged keys. |
| `agents-md` | `<workspace>/AGENTS.md`: the workspace `CLAUDE.md` with every `@import` inlined, after a short Codex preamble, then the workspace's `CLAUDE.attach.md` when it has one and `CLAUDE.md` does not import it. Details below. |
| `hooks` | `<codex home>/hooks.json`: the Dodd hooks: the checkpoint and facts (PreCompact, PostCompact, Stop), lessons, presence, notices and model advice (SessionStart, UserPromptSubmit), the guards (PreToolUse) and verify on Stop. Codex runs each once you trust it in `/hooks`. Your own hooks in the file are kept. A `hooks.json` that is a symbolic link stays one: the file it points to is written. "The hooks piece", below. |
| `attach` | Opt-in (`--attach` or `--only attach`; kept current once attached): every Codex session of the home, whatever its folder, sees the workspace. A managed block at the top of `<codex home>/AGENTS.md` (the short everywhere text and the workspace's `CLAUDE.attach.md`, inlined), the workspace `.codex/config.toml` `[shell_environment_policy.set]` keys, and `<codex home>/skills/<name>` links to the approved copy of each `<workspace>/.agents/skills/<name>` ([activation.md](activation.md)). `--detach` removes it. A Codex session started inside the workspace still reads `.agents/skills` itself, from the working files. [attach.md](attach.md). |

## Modes

| Mode | What it does | Exit |
| --- | --- | --- |
| (none) | Changes what differs. One line per piece: `ok`, `changed`, `skipped (<reason>)` or `fail (<reason>)`. | 0, or 1 when a piece failed |
| `--check` | Changes nothing. The same lines, with `drift` for what `sync` would change. `--json` is what doctor reads. | 0 all ok, 1 drift or failure, 2 cannot check (no `codex`) |
| `--dry-run` | Changes nothing. Prints what `sync` would change, as diffs. | 0, or 1 when a piece would fail |
| `--only <piece>` | Runs one piece. | |
| `--attach` / `--detach` | Adds the `attach` piece to the run, or removes what it added (only that piece). | |

A second `sync` reports every piece `ok` and writes nothing. Every write is
atomic (a temp file, then a rename); a file that is a symbolic link is followed,
so the link stays a link.

**Attaching a profile home.** A setup that runs Codex with its own `CODEX_HOME`
(a per-tool or proxy profile) attaches that home:
`node <core>/ops/scripts/codex-sync.mjs --ws <workspace> --only attach --codex-home <profile home>`.
Run only the `attach` piece from a checkout that is not the prod core: the
`hooks` piece writes the core path it runs from. [attach.md](attach.md).

**Where things are.** The workspace is `--ws`, else `DODD_HOME`. The Codex home is
`--codex-home`, else `CODEX_HOME`, else `~/.codex`. `codex` is found on `PATH`, or
at `DODD_CODEX_BIN` (when that is set, `PATH` is never searched). With no `codex`,
every piece is skipped and `--check` exits 2. The core is the checkout the script
runs from, or `--core`.

**Native connector workers.** Run the check in the worker's actual environment:
identify `CODEX_HOME` there, with `~/.codex` used only when it is unset. A desktop
connector can select a different home from a terminal session. Check that same
home with `node <core>/ops/scripts/codex-sync.mjs --ws <workspace> --only mcp
--check --codex-home <effective-home>`. If it reports drift, remove `--check` to
sync that home, then start or resume the worker through its connector. Before
task or log writes, require the worker to make a successful read-only Dodd call,
such as `dodd_brief` or `task_get`, and record the effective home and result.
A correct config file alone does not establish that an already-running worker
loaded it. Exit 2 means the check could not establish registration, not success.

**Staging.** On a staging copy of the workspace (`staging.mjs`), the `mcp` piece is
skipped: Codex keeps the prod workspace registered, as Claude does.

## The config.toml edit

`config.toml` holds everything Codex knows: MCP servers, trusted projects, plugins,
hook trust. `codex-sync` edits only the line range of `[mcp_servers.dodd]` and its
sub-tables (or appends them), and leaves every other byte as it was. It never
reads the file into a structure and writes it back. Dry runs and `--json` show the
dodd table only, and mask the values of keys `codex-sync` does not manage.

This writes the table directly instead of calling `codex mcp add`, which the
design proposed. The direct edit is one atomic write and the only way to promise
that nothing outside the table changes; `codex mcp add` would also need a second
edit for the timeouts. `codex mcp list --json` reads the configured server back
(checked with codex 0.166.0).

A dodd server defined inline (`dodd = { ... }` under `[mcp_servers]`) or with
dotted keys is refused: remove it and rerun.

## AGENTS.md

Codex has no `@import` and reads one `AGENTS.md` per directory, from the project
root down to the working directory. So `codex-sync` writes one flattened file:

1. **A header**, the first line:
   `<!-- GENERATED by dodd codex sync from <sources>; sources sha256:<a>; body sha256:<b>. Do not edit ... -->`.
   The sources are paths relative to the workspace. Hash `a` covers the sources
   (and the generator's format version); `b` covers the body. Both are computed on
   LF text, so a CRLF checkout of the same file still matches.
2. **The Codex preamble:** the core's `Codex.core.md` without its "Read
   `CLAUDE.core.md`" paragraph, since that content follows inline. It says how
   Claude tool names map to Codex, where the session id comes from, and to use
   `dodd wt` for worktrees.
3. **The workspace `CLAUDE.md`**, with each `@path` line (outside code fences)
   replaced by that file's content, recursively. An imported file loses its YAML
   frontmatter. A file imported twice is inlined once. Imports nest at most 5
   levels, as in Claude Code. A cycle, a missing target or a deeper chain is a
   failure, and nothing is written. Nothing else is removed: a block another tool
   manages between HTML comment markers stays as it is, so that tool keeps
   editing `CLAUDE.md`, the source.

**Edit the sources, never `AGENTS.md`.** `--check` reports `stale` when a source
changed since the file was written, `hand-edited` when the body no longer matches
its hash, and `missing`. An existing `AGENTS.md` without the header is never
overwritten: move it aside and rerun.

**Commit it in the workspace.** The workspace commits the generated file by its own
commit rule; `codex-sync` writes it and prints the reminder.

**The doctor reads it as a leaf.** The workspace instruction check (doctor,
`lib/instruction-imports.mjs`) does not follow references inside a generated file.

### The size cap

Codex reads at most `project_doc_max_bytes` of instructions (32 KiB by default)
and drops the rest silently. Whether the cap applies per file or to all the
`AGENTS.md` files it loads together is not confirmed here [verify]; in a workspace
there is normally one.

- When the flattened file is over the cap, `sync` refuses to write it and
  `--check` reports `over budget`. Both list the bytes of each source. This is
  computed even when no `AGENTS.md` exists yet.
- **The fix is shorter instructions.**
- **`--raise-cap [bytes]`** is the explicit stopgap: it sets the top-level
  `project_doc_max_bytes` in `config.toml` (by default the size plus 8 KiB, rounded
  up to 16 KiB), then writes `AGENTS.md`. It never lowers a cap that is already
  enough. It works with `sync` and `--dry-run`, not `--check`.
- The cap is read from the top level of `config.toml` only, not from a profile.

## Doctor

`doctor.mjs` has a **Codex** section, from `codex-sync.mjs --check --json`. Its rows
are never failures:

| Row | ok | info | WARN |
| --- | --- | --- | --- |
| Codex | | not installed (optional) | |
| MCP server | registered (HTTP `127.0.0.1:38474/mcp/codex`, or stdio `DODD_HOME` is this workspace) | not registered; a staging copy; a dev core | legacy config or points elsewhere |
| AGENTS.md | current, under the cap | not generated (and over budget, if it is) | stale, hand-edited, not generated by codex-sync, over budget |
| hooks | every Dodd handler set (listed as `<event>:<mode>`) | not installed, or out of date: names the handlers missing, changed or no longer written, then the sync command and the `/hooks` trust step | |
| attach | the home is attached and current | not attached (optional); drift on a staging or dev core | drift: the block, a managed key or a skill link differs (an edit to `CLAUDE.attach.md` needs a rerun for Codex) |

Each row that is not ok says the command that fixes it.

## Trying it

On a PC with Codex 0.166 or later and a released core that has `codex-sync`:

1. `node <core>/ops/scripts/doctor.mjs --ws <ws>`: the Codex section says what is missing.
2. `node <core>/ops/scripts/codex-sync.mjs --ws <ws> --dry-run`: read the
   `[mcp_servers.dodd]` diff and the AGENTS.md summary.
3. `node <core>/ops/scripts/codex-sync.mjs --ws <ws>`, then `--check`: all `ok`.
4. `git -C <ws> diff AGENTS.md`, then commit it in the workspace.
5. Start `codex` in the workspace. `/mcp` lists `dodd` as connected; `dodd_brief`
   returns the brief. Ask "what does the folder-first rule say?": the answer comes
   from the inlined `CLAUDE.core.md`.

## The hooks piece

`codex-sync` sets seven Dodd handlers in `<codex home>/hooks.json`, each in its own
matcher group at the end of its event. Each runs
`node <core>/plugins/dodd/hooks/codex-hook.mjs <mode> --ws <workspace>`, the Codex
adapter, which drives the same hooks as Claude Code (`lessons-hook.mjs`, the git
guard, `model-advisor.mjs`, `verify-hook.mjs`) the way `agy-hook.mjs` does for
Antigravity:

| Event | Mode | Matcher | Timeout | What it does |
| --- | --- | --- | --- | --- |
| PreCompact | `precompact` | | 10 s | Appends the session facts. |
| PostCompact | `postcompact` | | 10 s | Writes the local checkpoint. |
| Stop | `stop` | | 10 s | Appends the session facts, then the log reminder (docs/lessons.md, "The hooks"). Counts function, custom tool and shell calls in the rollout. Skips the reminder for `thread_source: "subagent"`, or for a delegated T3 thread ID when the rollout source is unknown. |
| SessionStart | `session-start` | | 10 s | The always-on lessons, the lesson approval line, the session line (`session_id: <thread id> with harness: codex`), other live sessions on the repo, a release hold in force; after a compaction, the line naming the checkpoint. Records the session's presence. |
| UserPromptSubmit | `prompt` | | 10 s | Prompt lessons, unseen notices, and the model advisor (harness `codex`: the model and effort from the rollout or `config.toml`). |
| PreToolUse | `tool` | `^(Bash\|apply_patch\|mcp__.*)$` | 15 s | Bash: the git guard (protected checkouts and branches, a release hold, outward text), then the tool lessons and guards; notices before a push, `wt land` or `gh pr create/merge`. `apply_patch`: each file the patch adds, updates, deletes or moves to is checked as Write or Edit against the guard lessons and the built-in approval guard (plain lessons never fire on edits). MCP tools: the tool lessons and guards. |
| Stop | `verify` | | 600 s | Verify on Stop: the Worktrees pack's `wt verify --quick` on the worktrees the session changed, blocking the stop on a failure. If they run out of time, the stop is allowed and a `systemMessage` says so. Without the pack, or with `DODD_VERIFY_ON_STOP=0`, it answers `{}`. |

**What Codex accepts.** Codex parses each answer with a schema per event that
rejects unknown fields (`codex-rs/hooks/src/schema.rs`, `engine/output_parser.rs`),
so the adapter builds every answer from the known fields only:

- SessionStart and UserPromptSubmit: `hookSpecificOutput.additionalContext`, or nothing.
- PreToolUse: `permissionDecision: "deny"` with a reason, and `additionalContext`
  for tool lessons. Codex has no `ask` (it rejects it, and `allow` without
  `updatedInput`). **A Dodd guard that would ask the user is a deny in Codex**,
  with its reason and a line telling the agent to give the user the exact command, who
  can run it in a terminal: what asks elsewhere (a guard lesson with `guard: ask`, the few
  exact commands of the built-in approval guard and of a release hold,
  [lessons.md](lessons.md), "The guard") stays closed rather than open. `DODD_OUTWARD_GUARD=0`, `DODD_GIT_GUARD=0` and
  `DODD_LESSONS_TOOL=0` turn their part off.
- Stop: `{ "decision": "block", "reason": ... }` (Codex continues the turn with
  the reason), or `{ "systemMessage": ... }` when verify ran out of time, else `{}`.
- PreCompact and PostCompact: nothing (`continue: false` would stop Codex).

The adapter always exits 0 and writes nothing on stderr; unreadable input gets no
answer (`{}` on Stop). Lessons run in the adapter process. The adapter checks
the event budget before each call and skips remaining files in a large patch
when time runs out (it fails open). A synchronous check already underway can
run until the harness timeout. Only the `stop` and `precompact` handlers write
the session facts.

- **The facts and the checkpoint.** PreCompact and Stop append the session facts
  to `<workspace>/.dodd/sessions/<thread id>/facts.jsonl` (tools, agents,
  failures, compactions; docs/lessons.md, "Session facts"). PostCompact writes the
  local checkpoint `checkpoint.md` beside it:
  - **What it holds:** the files patched, task ids, PRs and branch from the
    rollout, plus the compaction summary when the rollout's `compacted` record
    holds one in clear.
  - **Codex's own compaction** (remote) keeps that summary encrypted, so the
    checkpoint is often facts only. Before a `/compact` in a long session, save
    the decisions yourself with the `session_log_write` MCP tool
    (`kind: "checkpoint"`).
- **Switches.** `DODD_CHECKPOINT=0` turns the facts and the checkpoint off,
  `DODD_LESSONS=0` those and every lesson; each part keeps its own switch
  (docs/lessons.md).

Only handlers whose command names `codex-hook.mjs` are Dodd's; every other hook in
the file is kept, and a Dodd handler a newer core no longer writes is removed.

**Why `hooks.json` and not the plugin.** Codex also loads the Claude plugin's
`plugins/dodd/hooks/hooks.json` as plugin hooks and refuses it (`unknown field
modules`): that file is Claude's (its `modules` key loads the band), and loading
it in Codex would run Claude-shaped hooks and write the facts twice. Codex keys
the trust of a `hooks.json` handler by its place (event, group, handler index)
and the hash of its definition (command, timeout, status message, matcher), not
the script, so a core upgrade keeps the trust; plugin hook trust follows the
plugin's content and would ask again after every update.

**The trust step.** Codex runs a non-managed hook only after you trust its exact
definition: after `codex-sync`, start Codex, run `/hooks`, review the Dodd hooks it
lists as new or changed and trust them. `codex-sync` names them (`<event>:<mode>`).
Codex skips a hook until then, and asks again whenever its definition or place
changes (a new core path or workspace). The three handlers of the first release
(PreCompact, PostCompact and the first Stop) are written byte for byte as before
and stay first in their events, so their trust stands; the four new ones
(SessionStart, UserPromptSubmit, PreToolUse and the `verify` Stop) need one trust
each. `codex-sync` never trusts them for you.

**Checking the real payloads.** The adapter records the field names and types of
the first payload of each mode (never the values) in
`<workspace>/.dodd/codex/hook-payloads.json`. After one trusted session with a
`/compact`, that file should list `session_id`, `transcript_path`, `cwd` and
`trigger` for `precompact` and `postcompact`, `source` for `session-start`,
`prompt` for `prompt`, and `tool_name` and `tool_input` for `tool`.

## What is not done yet

From the Codex parity design, later units:

- **An ask in Codex.** Codex hooks cannot ask the user, so the guards that ask in
  Claude Code deny there (above). **Workaround:** the user runs the call
  themselves, or turns that guard's part off for the session.
- **SessionEnd and subagent events.** The adapter handles no SessionEnd,
  SubagentStart or SubagentStop: the facts come from Stop and PreCompact.
- **Skills** as junctions in `~/.agents/skills/dodd-<name>`, and **agents** as
  `~/.codex/agents/dodd-<name>.toml`. `--only skills|agents` says "not built
  yet" today.
- `upgrade.mjs` running `--check` after an upgrade, and task
  linking with Codex session ids.
