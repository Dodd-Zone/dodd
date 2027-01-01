---
name: session-summary
description: |
  Log the current session in one file, `summary.md`, under its mission (a short friction list included), then commit it; the full log (learnings and interaction log) only when asked. Use when the user says "summarize this session", "save session", "log this", "what did we do", "wrap up", or at the end of a substantial Dodd session.
metadata:
  version: "3.1.0"
  domain: dodd
  tags: [session, summary, logging, dodd, learning-loop]
---

# Dodd Session Summary

One file per session: `summary.md` with `schema: 3`. It holds what a later session or the user needs (what changed, what was decided, what was checked, what is open) and a short friction list for the learning loop. What the session did mechanically (skills, agents, tool failures, denials, compactions) is recorded by the Dodd hooks, where installed, in `.dodd/sessions/<id>/facts.jsonl`: do not list it.

**Full log, only on request** ("full log", "detailed log", or before a `dodd:improve` review): also follow `references/full.md` (`learnings.md` and `interaction-log.md`).

Skip the log for a trivial session (one question, no changes, no friction).

## 1. The session id

`session_id` is this session's id: `CLAUDE_CODE_SESSION_ID` in Claude Code (`echo $CLAUDE_CODE_SESSION_ID`, PowerShell `$env:CLAUDE_CODE_SESSION_ID`), `CODEX_THREAD_ID` in Codex, the Conversation ID in Antigravity; the session-start context also names it. `harness` is `claude-code`, `codex` or `antigravity`. In the Claude desktop app, `CLAUDE_CODE_HOST_SESSION_ID` holds the app's `local_…` id: record it as `app_session` when set. Never invent an id; leave a line out when its value is empty.

## 2. Read the checkpoint first

If `<workspace>/.dodd/sessions/<session_id>/checkpoint.md` exists, the session was compacted: read it before writing. It keeps decisions, changes and open items from before the compaction. Fold what still matters into the summary. The checkpoint is local and never committed.

## 3. Where it goes

Prefer the Dodd MCP tool **`session_log_write`** (`kind: "summary"`): it finds the folder from the session's existing folder, its task's linked mission, or its parent session (else the general mission), and works from any working folder (a worktree, Codex, Antigravity). Pass `task` when the session worked on one, `home` to name the mission yourself (refused when the session already has a folder in another mission), and `slug` (2-4 words) for a new folder.

**When the tool is missing or doesn't answer,** save the text to a file outside `content/` and run the command. It uses the same rules and needs neither the dashboard nor the MCP server:

```
dodd log write --file <summary.md> [--task <id or key>] --ws <workspace>
```

- Without `dodd` on the PATH: `node <core>/ops/scripts/dodd.mjs log write …` (`<core>`: step 5).
- `--home` and `--slug` are as above. `--session <id>` names the session when the environment has no id (Antigravity).
- Exit 0: the log is written, and the answer names its `path` and `version`. Any other exit: nothing was saved, and the message says why. Don't write around a refusal by hand.
- **A log that is there already** is replaced only with the version you have read. The refusal names the file and its `version`: read the file, carry over what is still needed, and run it again with `--if-version <version>`. When you save again yourself, pass the `version` of your last save.

Only when the command can't run either, write the file yourself:

| Case | Folder |
|---|---|
| Work on a mission (work on Dodd itself included) | `content/missions/<mission>/sessions/YYYY-MM-DD-<slug>/` |
| No mission, or no task | `content/missions/general/sessions/YYYY-MM-DD-<slug>/` |

Reuse the folder that already records this session (`session_id` in its `summary.md` or `handoff.md`). If none fits and the work warrants a new mission, propose it rather than creating it. There is no top-level `content/sessions/`.

## 4. Write `summary.md`

First: did a mistake that one of the shown lessons already names happen again? Then add a friction signal with `recurrence-of:` and that lesson's id (its folder name).

````markdown
---
type: session
schema: 3
session_id: <id>
harness: claude-code
app_session: local_<uuid>        # only when CLAUDE_CODE_HOST_SESSION_ID is set
date: YYYY-MM-DD
status: complete                 # complete | partial | blocked
task: T-NNNN                     # when the session worked on a task (a list for several)
tags: [<project or topic keys>]
---

# <Title>

<2-3 sentences: what was done and where it stands.>

## Changes
- `path`, repo#PR or branch: what changed. At most 10 lines; group the rest.

## Decisions
- <decision>: <why>. At most 5.

## Checked
- <what was verified, and how>. One line each; leave the section out when nothing was checked.

## Open
- [ ] <unfinished item>

```yaml
friction-signals:                # at most 5, the ones that cost time; leave the block out when none
  - type: retry                  # one of the 11 types below
    what: <one line: what happened>
    recurrence-of: <lesson id>   # only when an existing lesson covers it
    injected: false              # with recurrence-of: was the lesson in context before the problem?
improvement-candidates: []       # changes to Dodd's machinery this session suggests (see below)
```
````

Rules:

- **Size:** about 2.5 KB. Only the first paragraph and Changes are required; leave empty sections out. Links to related missions as `[[alias|Title]]` are welcome.
- **Friction types:** `tooling-limit`, `wrong-direction`, `iteration-on-content`, `convention-mismatch`, `workaround`, `retry`, `assumption-fail`, `scope-creep`, `missed-agent-dispatch`, `user-correction`, `missing-context`. `severity` (low, medium, high; low by default), `root-cause` and `improvement` are optional. Record real friction only; planned work is not friction, and the facts file already counts tool failures.
- **`recurrence-of`:** when a problem repeats an existing lesson (`content/vault/lessons/<id>/`; this session's injections are in `.dodd/lessons/fired.jsonl`), set it, and `injected: true|false` if you know whether the lesson was in context before the problem. A recurrence after injection means the lesson is not working: say so in `what`.
- **`lesson-candidate`** (on a signal, when no lesson covers it): `title`, a one-sentence `summary` of at most 240 characters, `category` (action, topic, behaviour, preference or reference). The user decides in Review; never write lesson or memory files yourself.
- **`improvement-candidates`:** `title` (at most 160 characters), `summary` (at most 600), `layer` (core, pack, workspace, lesson or unsure), `evidence` and an optional `detail` written for someone deciding without this session. A bug in a tool is a fix to propose here, not a lesson. They reach Review; never open issues or edit the core for them yourself.
- **Wrong project knowledge:** if a project source said something false, correct it with `knowledge_propose_update` (`apply: true` when a check proved it) and name it; say under Open what waits for the user in Review.
- **Evidence, not claims:** Checked lists what was actually run or read. Say what was not verified.

## 5. Check it

`node <core>/ops/scripts/lessons.mjs logs --file <path to summary.md>` must print `ok: valid schema v3 log` (`session_log_write` and `dodd log write` run the same check). `<core>` is the Dodd core checkout: the `DODD_CORE` environment variable, else `dodd-core` beside the workspace folder.

## 6. Open items

If Open has items and the Dodd MCP tools are available, offer one task per item (title, project, owner `me`, or `ai` with a `## Brief`). Create them only on the user's yes, with `source` set to the summary's path, and link this session with `task_link_session`. For unfinished work the next session must resume exactly, suggest `dodd:handoff`.

## 7. Commit

```
node <core>/ops/scripts/commit-content.mjs --paths <session folder> [<other files this session changed>] [--task T-NNNN]
```

- Paths are workspace-relative. Never `git add -A`; leave out files other sessions wrote and anything the user said not to commit. The checkpoint lives in `.dodd/`, outside the folder, and is never committed.
- The script reads the workspace from `DODD_HOME`; set it for the command if it is unset.
- Report its last line. Exit 1 (a secret): tell the user the file and rule, never the value. Exit 2 or 3: report the message and leave the files uncommitted. In a workspace that is not a git checkout, skip this step and say so.

## 8. Tell the user

One line: `Session logged: <path>` with the number of friction signals and open items, and the commit's result.
