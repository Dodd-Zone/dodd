---
name: add-folder
description: |
  Add another repo's folder (usually a `dodd wt` worktree under the wt root) to
  this session when the work moves to a repo other than the session's cwd, so
  that repo's skills load, then read its CLAUDE.md and AGENTS.md by hand. Use it
  right after `dodd wt create`, when the user says "work on <repo>",
  "add the folder", "add-dir", or when you are about to edit files outside the
  cwd in a repo with its own instructions. The user approves every added folder;
  you never add one silently. Not for: creating the worktree (that is
  `dodd wt create`, with the Worktrees pack), or working inside the Dodd workspace itself.
metadata:
  version: "1.0.0"
  domain: dodd
  tags: [dodd, worktrees, add-dir, sessions, context]
---

# Add the repo folder to the session

A session that starts in the Dodd workspace and then works on another repo does
not see that repo's skills or instructions. Adding the repo's folder to the
session fixes part of that; reading its instructions yourself covers the rest.
Background: the Worktrees pack's `docs/worktrees.md`, "Add the folder to the session".

## 1. Find the folder

The repo's worktree, absolute path. After `dodd wt create --json` it is the result's
`path`, and `addFolder` holds the ready-made instructions. Otherwise `dodd wt list --json`
(with the Worktrees pack), the task's `worktree` field, or the folder the user names. Work in a worktree, never in a base or prod
checkout.

## 2. Add it (the user approves)

- **A directory-request tool is available** (in the Claude desktop app a tool
  named like `request_directory`): call it with the absolute path. The user sees
  and approves it. In bypass or auto mode the app may grant a folder inside a
  trusted workspace without asking: say in your reply which folder you added.
- **No such tool:** ask the user, with the exact steps for their harness, then
  wait:
  - Claude desktop: "+" > "Add folder", pick the path.
  - Claude CLI: `/add-dir <path>` in the running session, or a new session with
    `claude --add-dir <path>` (pipe the prompt on stdin: `--add-dir` takes
    several values and swallows a trailing prompt).
  - Codex: `codex --add-dir <path>` only makes the folder writable. For the
    repo's own AGENTS.md, start a Codex session in it: `codex -C <path>`.
- If the user declines, carry on with absolute paths and step 3.

## 3. Read the repo's instructions yourself, always

What loads from an added folder (CLI trial 2026-11-06, Desktop checked for
skills only):

| From the added folder | Loads? |
|---|---|
| `.claude/skills/` | Yes |
| `CLAUDE.md` | Only with `CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD=1` in the session's environment (untested in the desktop app) |
| `AGENTS.md` | No, even with the variable |
| `.claude/settings.json` hooks | No |
| settings, path-scoped `.claude/rules/` | Did not load in the trial |

So, whether or not the folder was added: Read `<path>/CLAUDE.md`,
`<path>/AGENTS.md` and `<path>/.claude/settings.local.json` if they exist, say
which project you entered and that you loaded its context, and follow its rules
for its code (Dodd's own conventions still apply to what is filed back in the
workspace). Its hooks will not run, so run its checks (lint, tests) yourself.
