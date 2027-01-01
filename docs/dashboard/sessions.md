# Sessions `/sessions`

What your agents and you did, on this computer, newest first: sessions of Claude Code, Codex and T3 Code, and runs of jobs. Antigravity's are not listed.

- **You see your own first.** What an agent or a job started is under **Started by**.
- **Search** reads what was said, also by subagents, and the name each session has in the list: after a rename the new one, not the ones before. Every word has to be in the name, or in one message. The index of what was said is made in `.dodd/cache/sessions-index/` at the first search; until it is whole, a line says how far it is. Names need no index.
- **An open session** has the transcript, and beside it model, time worked (pauses over 30 minutes left out), tokens, task, mission and session log. Values that look secret are masked, there and in the search. The middle of a very long session is left out, and the page says how
  much.
- **Working now** means that something was written in the last 10 minutes. The list reads again every minute.
- **What can't be read** is named above the list, and the rest stays. A folder that needs more than 20 seconds shows its sessions as they were read last.
- **Address:** `q`, `where` (`claude-code`, `codex`, `t3`, `job`), `project`, `status` (`active`, `past`), `by` (`agents`, `all`), `limit` (50 to 500), `session`.

## Where transcripts are read

| Agent | Folder |
| --- | --- |
| Claude Code | `~/.claude/projects/` (or `CLAUDE_CONFIG_DIR`) |
| Codex | `~/.codex/sessions/` (or `CODEX_HOME`) |

**More folders.** A tool that gives an agent a home of its own (T3 Code can) writes its sessions there. Add that home on [Providers](providers.md), or in `.dodd/machine.yaml`:

```yaml
version: 1
agentHomes:
  claude:
    extraHomes: ['<absolute path of the folder that holds projects/>']
    names: # optional
      '<the same path>': 'Second computer'
  codex:
    extraHomes: ['<absolute path of the folder that holds sessions/>']
```

A session found in two folders shows once. To go on with a session from another home, set `CLAUDE_CONFIG_DIR` or `CODEX_HOME` to that home first.

**Untracked sessions,** which `dodd_brief` counts, are your Claude Code sessions of the last 7 days without a task, a session log or a dismissal. A log is a `summary.md`, `handoff.md` or `interaction-log.md` under a mission with the session's id as `session_id`.
