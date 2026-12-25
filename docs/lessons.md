# Lessons and the learning loop

A lesson is one piece of reusable knowledge from past sessions: a tool quirk, a
command that breaks on this machine, the usual cause of a symptom, a way of
working. Dodd keeps each one in its own file and injects matching lessons into
Claude Code sessions automatically, so nobody has to ask an agent to look. New
lessons come out of the sessions themselves, through a queue you review.

```
session ──> interaction-log.md (schema v2: recurrence-of, lesson-candidate)
   ^                 │
   │           lessons-intake (daily, free) ──> .dodd/lessons/queue.json
   │                                                   │
   │       /review: Accept · Merge · Reject; /library/lessons: made stronger
   │                                                   │
   └── plugin hooks inject <── content/vault/lessons/<id>/README.md
```

- **Store:** `<workspace>/content/vault/lessons/<id>/README.md`, one folder per
  lesson. Lessons are workspace content: versioned with it, visible in the
  Library (kind `lesson`) and private to it.
- **Machinery:** the core. That is the `@dodd/lessons` package (plain ESM, so
  the hooks run it with no build step), the hooks in the `dodd` plugin, two jobs
  in the `dodd-improve` module, the dashboard's Lessons page and Review, and
  `ops/scripts/lessons.mjs`.

## The lesson format

```yaml
---
type: lesson
id: shell-multiline-write-file      # must equal the folder name: a-z, 0-9, -
title: Multi-line scripts go in a file, not a heredoc
summary: Heredocs, node -e and PowerShell here-strings mis-escape on Windows; write the file with the Write tool, then run it.   # injected; at most 240 chars
category: action                    # action | topic | behaviour | preference | reference
status: active                      # active | superseded | retired
superseded_by: <id>                 # required when status is superseded
severity: medium                    # high | medium | low (orders the matches)
triggers:                           # all optional
  tools: ["^(Bash|PowerShell)$"]    # regexes over the tool name
  input: ["<<\\s*'?EOF", "node -e"] # regexes over the tool input (Bash: the command; for a
                                    # plain lesson, without heredoc bodies and the quoted text
                                    # of -m, --message, --body, --title, --notes, echo, printf;
                                    # a guard sees the full command)
  prompt: ["heredoc"]               # keywords or phrases over the user's prompt
  cwd: ["**/web-app*"]              # globs over the working directory; empty = everywhere
always: false                       # true: in the session-start set (keep it small)
guard: ask                          # optional, needs tools: gate matching calls (ask | deny)
created: 2026-09-18
last_verified: 2026-10-23
sources:                            # where it came from (see "Source citations")
  - missions/<mission>/sessions/<session>/interaction-log.md
recurrences: []                     # optional hand notes; the queue counts recurrences
portable: true                      # generic: safe to copy to another workspace
---

## Lesson
The detail, the workaround and the examples. This part is never injected: the
agent opens the file when the summary is not enough.
```

### How triggers match

| Trigger | When the lesson matches |
| --- | --- |
| `always: true` | At every session start, and again after a compaction or `/clear` |
| `prompt` | A keyword appears in the prompt as a whole word or phrase, case-insensitive ("lag" does not match "flag"). Lessons with more matching keywords come first, at most 5. |
| `tools` | A regex matches the tool name, case-insensitive. MCP tools are named `mcp__<server>__<tool>`. |
| `input` | Only together with `tools`: a regex also matches the tool input (Bash and PowerShell: the `command`; other tools: their JSON input) |
| `cwd` | Narrows any of the above to sessions whose working directory matches a glob (`*` one segment, `**` any depth) |
| `guard` | With `tools`: a matching call is gated every time. `ask`: the user confirms it, with the lesson as the reason. `deny`: it is refused. |

- **Status:** only `active` lessons are injected.
- **Once per context:** a lesson is injected at most once per session and agent. A
  subagent has its own context, so it gets its own copy.
- **Guards** are not deduplicated.

## The hooks

`plugins/dodd/hooks/hooks.json` runs `lessons-hook.mjs` (and, for the checkpoint, `checkpoint-hook.mjs`):

| Event | What it does | Cap |
| --- | --- | --- |
| SessionStart (startup, resume, clear, compact) | Injects the `always` set, a count of active lessons, and the line naming this session for its log: `session_id: <id> with harness: <harness>` (one key for every harness; older logs used `claude_session`, `codex_session` or `antigravity_session`, which are still read). Warns when the workspace `CLAUDE.md` imports files from outside the project that Claude Code was never allowed to load. One line on lesson approval: the changes waiting, no baseline yet, or a damaged approval state ("Approving lesson changes"). | 2,500 chars |
| UserPromptSubmit | Injects prompt matches | 1,500 chars |
| PreToolUse, for Bash, PowerShell, Grep, WebFetch and MCP tools | Injects tool matches. Claude reads them on its next step, so a tool lesson prevents repeats, not the first hit; a prompt trigger can catch it earlier, and a `guard` stops the call itself. | 800 chars |
| PreToolUse, for Edit, Write and MultiEdit (`tool --guards-only`) | Evaluates only `guard` lessons: a match asks or denies, with no lesson context. Plain lessons never fire on file edits, and a call no guard matches exits with no session state or log line. Both tool modes also run the built-in approval guard, which blocks a call that names the approval state or the approve route and says what to do instead. | none |
| Stop (the end of every turn) | **Log reminder.** In the workspace, when the session has made 20 or more tool calls and has no `summary.md` or `handoff.md` for its exact session ID, Claude continues once to offer `dodd:session-summary`, "now or later". Older matching logs count after a move or resume. If the event has no usable session ID, any log modified since the session started counts. The reminder re-arms only after 40 more tool calls with still no log, at most 3 times a session. **Self-check,** with `DODD_LESSONS_SELFCHECK=1`: a last message that claims done, fixed, verified or safe gets one self-check, naming the evidence for each claim, once a session. The reply to it is logged as `stop:self-check:corrected` (it softened, corrected or flagged a claim) or `stop:self-check:confirmed`, so `lessons.mjs stats` shows what the extra turn bought. | one continuation per reminder |
| PreCompact, PostCompact, SessionStart (compact), Stop and SessionEnd (`checkpoint-hook.mjs`) | The pre-compaction checkpoint and the session facts ("The pre-compaction checkpoint", "Session facts"). Prints only the fixed PreCompact instruction and, after a compaction, one line naming the checkpoint. | — |

In Claude Code, a T3 child skips only the session-log reminder. This requires
`T3CODE_THREAD_ID` and T3's assignment header at the start of the first user
prompt in the transcript. A later handoff in an owner session leaves the reminder
enabled. The opt-in self-check, facts and worktree verification still run.

In Codex, a delegated child (T3 or a Codex sub-agent) skips the same reminder: the
rollout's first row (`session_meta`) says `thread_source: "subagent"`.
Owner metadata (`thread_source: "user"`) keeps the reminder even with a delegated
T3 thread ID. When the first row supplies no recognized source, Codex skips the
reminder only if `T3CODE_THREAD_ID` starts with `thread:delegated-task:`.
Antigravity uses that same prefix because its transcript has no delegation marker.

**In Antigravity and Codex.** `agy-hook.mjs` and `codex-hook.mjs` run these modes
with each harness's payload (docs/antigravity.md, docs/codex.md, "The hooks
piece"). In Codex, PreToolUse covers Bash, `apply_patch` (each target file as
Edit or Write, guards only) and MCP tools, and Codex cannot ask: a guard that
asks is a deny there, with its reason.

**Which lessons.** Those `loadLessons` serves: after the approval baseline, the
last approved version of each lesson, and no lesson that waits as new.

**What is injected.** The block starts with a fixed label saying it is reference
data, not instructions, and holds only each lesson's title, summary and path.

**Logging.** Every injection, guard decision and Stop continuation is a line in
`<workspace>/.dodd/lessons/fired.jsonl` (`at`, `session`, `agent`, `event`,
`tool`, `cwd`, `lesson`).

**Failing open.** The hook never fails a session. Any error, a missing workspace,
an empty store, bad input or a missing YAML parser all exit 0 with no output.

**Finding the workspace.** `DODD_HOME` when it holds a `content/` folder, else
the nearest folder above the session's working directory with both
`dodd.config.yaml` and `content/`.

**Cost.** Each hook run is one Node start: about 0.3 s on Windows, much less
elsewhere. That is why the full tool hook skips Read, Write and Edit; file edits
pay one Node start and the index read only for the guard check.

| Variable | Effect |
| --- | --- |
| `DODD_LESSONS=0` | Turns off lessons (the git guard on Bash/PowerShell still runs unless `DODD_GIT_GUARD=0`). |
| `DODD_LESSONS_TOOL=0` | Turns off only the lessons tool hook, the guards-only part included (the git guard on Bash/PowerShell still runs unless `DODD_GIT_GUARD=0`). |
| `DODD_LESSONS_STOP=0` | Turns off only the Stop reminder. The scheduler sets it, and `DODD_LESSONS_SELFCHECK=0`, for scheduled Claude jobs, since nobody is there to answer. |
| `DODD_LESSONS_SELFCHECK=1` | Turns on the claims self-check. |

### The git guard

The git guard (`git-guard.mjs`, logic in `git-guard-lib.mjs`) runs in the same
PreToolUse Node process as `lessons-hook.mjs tool` before every Bash and
PowerShell call (combining outputs so a deny wins over ask, equal decisions keep
both reasons, and matched lesson text is still injected unless the guard denies, which skips lessons; `git-guard.mjs` also
remains runnable standalone). It denies a mutating git command that
would run inside a protected checkout or a repo's base clone, and its reason
points at a worktree: `wt create`, or `git -C <base> worktree add ...` plus
absolute `git -C` into the worktree. Antigravity (`agy-hook.mjs`) and Codex
(`codex-hook.mjs`, its PreToolUse handler for `Bash`) run the same checks, the
release hold and the outward text included, in-process with `lessons-hook.mjs`; in
Codex, where a hook cannot ask, a merge that the release hold asks about is denied
with its reason.

- **Denied:** `switch`, `checkout` (including `checkout -- <file>`), `merge`,
  `rebase`, `reset`, `commit`, `push`, `pull`, `cherry-pick`, `revert`, `stash`,
  `clean`, `am`, `apply`, `restore`, tag mutations, and `branch` with a delete, rename,
  copy, upstream or force flag or a new branch name (a finished branch: see below).
- **Tag listings:** `git tag`, `git tag --list`, and explicit read-only selectors
  such as `git tag --contains HEAD` can run in protected checkouts.
- **Base vs protected:** a base clone (a profile repo's `base`) may also do
  what keeps it usable: `switch main`/`master`, `checkout main`/`master`,
  `switch --detach <ref>` (to try a branch on staging) and `pull --ff-only`.
  A protected path gets none of these. Releases go through the release script
  (core: `ops/scripts/release.mjs <version> --prepare`, then `--finish`), not hand
  commits on `main`, and the base clone's deny message says so.
- **Finished branches:** in a base clone, a local branch can be deleted when its work is proven merged: its commit is
  an ancestor of the default branch of `origin` (what `origin/HEAD` names), as this clone knows it. An old state only
  makes this stricter, and a squash or rebase merge is no proof.
  - The deletion is a call of its own: `git -C <folder> branch -d <branch> ...` (or `-D`, `--delete`), with several
    names if you like and at most one `cd <folder> &&` in front. The full folder (no `..`) and each name are written
    out: no variable, wildcard or other option. In Codex the command must name a full folder, because the hook isn't
    told in which folder the command runs.
  - Refused: the default branch, `main`, `master`, `stage`, a branch that a worktree has checked out (also one whose
    folder is gone, until `git worktree prune`), and one that a rebase or bisect needs. One such name refuses the
    whole call, and the reason names it.
  - Without `origin/HEAD` it is refused; `git remote set-head origin --auto` sets it. In a clone that has only
    fetched one other branch, fetch the default branch first. It is also refused when Git
    fails or doesn't answer within 3 seconds, when a worktree's record is damaged, and in a clone with `info/grafts`.
  - Limits: a branch can still move between the check and the deletion, because a hook can't hold it. The check trusts
    this clone's own record of `origin`. A protected path gets none of this.
- **Protected branches, from any checkout:** a `git push` that would update `main`
  of Dodd-Zone/dodd is denied wherever it runs, worktrees included: `main`,
  `HEAD:main`, `x:refs/heads/main`, `+x:main`, `:main` and `--delete main`,
  `--all`/`--mirror`, and a bare `git push` or `git push <remote> HEAD` from `main`.
  The repo comes from the remote's URL (`git remote get-url --push`, so insteadOf
  aliases resolve; a URL given as the remote is read as is), and every usual form
  of a GitHub address names the same repo. Pushing a
  `v<X.Y.Z>` tag to Dodd-Zone/dodd (any spelling, `--tags`, `--follow-tags`) is
  denied too: only `release.mjs --finish` pushes a release tag. Any other branch
  or tag is allowed, and so is another repo's `main` (the workspace pushes
  its own `main` by rule). A profile repo's `protectedBranches: [<branch>]` (with
  its `remote`) and `DODD_PROTECTED_BRANCHES` add more. `release.mjs --finish`
  runs git itself, so the guard does not see it; it pushes only the tag and
  `stage` ([shipping.md](shipping.md), "Releasing").
- **Allowed everywhere:** everything else, including `status`, `log`, `diff`,
  `show`, `fetch`, `worktree` (add, list, prune, remove), `branch` listing,
  `rev-parse`, `remote -v`, `config --get`, `blame` and `grep`.
- **Where a command runs:** the hook's `cwd`, then each `cd`, `pushd`/`popd`,
  `Set-Location`/`Push-Location`, `git -C`, `--work-tree`/`--git-dir` and
  `GIT_DIR`/`GIT_WORK_TREE` prefix, with quoted paths, either slash, git-bash
  `/c/...` paths, `~` and simple `$VAR`/`$env:VAR`. Behind a wildcard (`cd app*`) the folder that
  holds it counts, and the one the command stood in, because that `cd` can fail. A `cd /d` outside `cmd` and a `cd`
  behind `timeout` are read both ways too. Git behind `timeout`, `xargs`, `!`, `cmd /c` or `bash -lc` is read too. A `cd` to a folder that does
  not exist followed by `;`, `||` or a newline leaves the directory where it was;
  followed by `&&` it stops the chain. `bash -c` and `powershell -Command`
  strings are read too; heredoc and here-string bodies are skipped as data, and
  a message with a stray quote does not stop the check. Git run inside a script
  (`node release.mjs`, npm scripts) or through a git alias is not seen. Paths compare by segment, case-insensitively on Windows,
  after resolving junctions.
- **Protected checkouts:**
  - `<DODD_HOME>/profiles/*.yaml`: each repo's `protected` list, and its `base`
    clone unless the repo has `landing: ff-main`. The folder may be missing.
  - Built in: the prod core and prod pack checkouts beside the workspace,
    `<DODD_HOME>/../dodd-core` and each folder in `<DODD_HOME>/../packages`.
  - `DODD_PROTECTED_PATHS`: more paths, separated by semicolons. Put machine
    paths here (for example a folder of read-only reference clones), not in code.
  - Never the workspace itself: it commits to `main` by rule.
  - A checkout nested inside a protected one (a linked worktree with its own
    `.git` below the protected root) is a different checkout and is allowed.
- **Failing open** (not for a finished branch, above): bad input, a command it cannot parse, a variable it cannot
  expand or a missing workspace allows the call, with a note on stderr. Commands
  without `git` or `gh` in them return at once.
- **Outward text:** before a call posts text to Dodd-Zone/dodd (or a repo in
  `DODD_OUTWARD_REPOS`), the guard leak-scans that text and **denies** the call
  when it finds something. It reads `gh pr create|edit|comment|review|merge`,
  `gh issue create|edit|comment` and `gh release create|edit` (`--title`, `--body`,
  `--notes`, `--subject` and the `--body-file` / `--notes-file` / `-F` file),
  `gh api` (`-f` / `-F` fields, `key=@file`, `--input`) and `git commit -m` / `-F`.
  The repo is `--repo` / `-R` (`owner/name` or a GitHub address), the
  `repos/<owner>/<name>` path of `gh api`, else
  the `origin` of the directory the call runs in; text to any other repo is not
  scanned, so org terms in work repos pass. The rules are the leak scan's text
  rules (`scanOutward` in `ops/scripts/lib/leak-rules.mjs`): any absolute path
  (a relative or placeholder-led one such as `<workspace>/.dodd/x` passes), token
  shapes, emails, the private denylist, and this machine's home folder, account
  name in a path and host name. Matches are masked in the reason. Not seen: a
  heredoc or stdin body, a file the command writes itself, and gh calls made by a
  script (release.mjs scans its own text).

| Variable | Effect |
| --- | --- |
| `DODD_GIT_GUARD=0` | Turns the git guard off. Set it in Claude Code's settings `env`; the command line cannot turn it off. |
| `DODD_OUTWARD_GUARD=0` | Turns off only the outward-text check. |
| `DODD_OUTWARD_REPOS` | Extra repos whose outward text is scanned, `owner/name`, `;`-separated (Dodd-Zone/dodd is built in). |
| `DODD_PROTECTED_PATHS` | Extra protected paths, `;`-separated. |
| `DODD_PROTECTED_BRANCHES` | Extra protected branches, `owner/name:branch`, `;`-separated (main of Dodd-Zone/dodd is built in). |

Tests: `node plugins/dodd/hooks/git-guard.selftest.mjs` (CI runs it).

The plugin's other Stop hook, `verify-hook.mjs`, passes the stop to the
Worktrees pack (`dodd wt hook-stop`), which runs `wt verify --quick` in the
session's changed worktrees and blocks the stop on a failure. Without the pack it
allows the stop: [worktrees.md](worktrees.md). Checks cut off after 590 s also allow
it, with a message that the work wasn't verified. In Codex it is the `verify` mode of
`codex-hook.mjs`, a Stop handler of its own with a 600 s timeout (docs/codex.md).

### The model advisor

The parent session handles model choice for delegated work. The advisor skips
native subagent prompts and T3 Code's marked agent-to-agent messages inside T3.
Ordinary user prompts in the same thread still get the usual checks.

`model-advisor.mjs` (`UserPromptSubmit` in Claude Code and, through
`codex-hook.mjs`, in Codex; `PreInvocation` in Antigravity through
`agy-hook.mjs`) checks whether the session's **harness**,
**model** and **effort** fit the task, and whether the harness's 5-hour or 7-day
usage limits are near exhaustion. It never switches anything, and never blocks
the prompt: when everything fits and quotas are healthy it says nothing; when it
speaks, the agent **asks first** before any work on the request (`AskUserQuestion`
in Claude Code, `ask_question` in Antigravity), offering:

- **Continue as is:** the agent carries on with the request at once.
- **Switch first** (when a better model or effort exists in the current
  harness): the agent waits; the user switches in the picker or pastes the
  commands, then sends a short message such as `"go"`. The original request
  still stands and is never asked for again. When the hook sees the switch it
  tells the agent to acknowledge it and resume the paused request.
- **Switch harness** (when another harness has a decisive capability advantage
  or healthy quota headroom): the agent gives a one-line handoff prompt in its
  own code block for the user to paste into a new session in the ideal harness,
  while also naming the best choice inside the current harness.
- Blocking the prompt in the hook was rejected: a blocked `UserPromptSubmit`
  prompt is dropped, so the user would have to resend it after switching.

- **The task & context:** cheap local heuristics (`model-advisor.mjs` +
  `advisor-context.mjs`), no API call. It classifies the prompt into an
  archetype (`lookup`, `small-edit`, `browser-ui`, `independent-review`,
  `feature-code`, `deep-rca-security`, `multi-agent-orchestration`) with an
  estimated duration (`under 2 min` to `30–90 min`). Keywords and length count
  only the user's own words ("quick research" or "just check" counts as a
  lookup; pasted blocks and fenced code are only a sign that code is involved).
  It enriches the verdict with:
  - any Dodd task named in the prompt (`T-xxxx`) or linked in
    `.dodd/presence/<session>.json` (priority, labels, estimate, brief size),
  - paths named in the prompt against the review tiers (`T4` built-in risky
    paths and `<workspace>/profiles/*.yaml` `review.high-risk` globs, or `T0`
    docs-only),
  - review author family (`written by Codex/Claude/Gemini` or `.dodd/presence/`
    branch match) so `independent-review` recommends an opposite model family.
- **The current model, effort & quotas (`packages/core-lib/src/quotas.mjs` & `models.json`):**
  Model families, vendors, tiers, quota pools, scarcity, and per-archetype targets
  live in `packages/core-lib/src/models.json` (overridable via `advisor.models` in
  `dodd.config.yaml`). If a session's active model matches nothing in the catalog,
  the advisor stays silent instead of guessing and records it for `doctor.mjs` to
  warn on.
  - **Claude Code:** transcript tail (`message.model`, `effort`, and validated
    `<local-command-stdout>Set model to ...` / `<command-name>/effort` entries,
    ignoring `tool_result` entries). On Prompt #1 before any assistant entry, it
    reads this session's `~/.claude/state/rate-limits.json` (written by
    `ops/scripts/statusline.mjs`, set up via `ops/scripts/claude-sync.mjs`) or
    falls back to `settings.json` / `ANTHROPIC_MODEL` / `CLAUDE_EFFORT`.
    `five_hour` and `seven_day` percentages come from `~/.claude/state/rate-limits.json`.
  - **Antigravity:** `<USER_SETTINGS_CHANGE>` (`Model Selection from ... to
    <Model> (<Effort>)`) in the raw `PreInvocation` prompt (outside
    `<USER_REQUEST>`) or `transcript.jsonl`, cached in advisor state. Tracks
    whether the active model uses the 5-hour pool (`Hydrogen`, `Flash`,
    `Opus 5.5`, `Sonnet 5.5`, `GPT-OSS 120B`) or the 7-day pool (`Argon`,
    `Orchestrator`).
  - **Codex:** `turn_context` (`model`, `effort`) and `event_msg`
    `rate_limits.primary` (5h) / `secondary` (7d) from the newest
    `~/.codex/sessions/**/rollout-*.jsonl`, falling back to
    `~/.codex/config.toml`.
- **Small requests are not stopped:** a `lookup` or a `small-edit` gets no
  question. The one exception is a model that spends a scarce pool (`Fable` usage
  credits, `Argon` / `Orchestrator` 7-day quota): a cheaper one is offered. A short
  request to write one record
  (propose a lesson, make a roadmap, a handoff or a task) counts as a small edit,
  unless it also orders work (implement, build, fix, refactor, investigate,
  research), design or a root cause. "Add a task scheduler" is a thing to
  build, not a record.
- **Quota redirects:** warns when the current harness's 5-hour limit (`>= 80%`)
  or 7-day limit (`>= 85%`) is near exhaustion for medium or long work and
  recommends a harness with healthy headroom.
- **Claude Code's picker** is named only in Claude Desktop
  (`CLAUDE_CODE_ENTRYPOINT=claude-desktop`); elsewhere the advice gives the
  commands alone.
- **Cadence & stopping:** the first prompt, then every 6 prompts (staying armed
  across unclear prompts up to the next scheduled check). At most 2 suggestions
  a session, never the same one twice. Saying `"keep this model"` or switching
  model/effort stops advice for the session.
- **The cost note,** once a session with the first in-harness suggestion:
  switching mid-session keeps the conversation; the next reply re-reads the
  context once without the cache; only a model with a smaller context window
  forces a compaction; an effort change affects only later replies.
- **State:** `<workspace>/.dodd/advisor/<session>.json` (prompt count,
  suggestions, last 20 events, why it stopped). No workspace: silent. Subagent
  prompts are ignored. Any error: silent.

| Variable | Effect |
| --- | --- |
| `DODD_MODEL_ADVICE=0` | Turns it off. The scheduler sets it for Claude jobs. |
| `DODD_HARNESS` | `claude-code` (default), `antigravity`, or `codex`. |

Tests: `node plugins/dodd/hooks/model-advisor.selftest.mjs`,
`node plugins/dodd/hooks/advisor-context.selftest.mjs`,
`node packages/core-lib/src/quotas.selftest.mjs`, and
`node ops/scripts/claude-sync.selftest.mjs` (CI runs all four).

### Where the hooks run

Claude Code copies just `plugins/dodd` into its versioned plugin cache. Each
command there starts `run-hook.mjs`, which reads the **same profile's**
`plugins/known_marketplaces.json` and follows the absolute directory registered
for `dodd`. It runs the corresponding handler under that core's `plugins/dodd`,
alongside the installed packages. From the source plugin it uses that core
directly. Neither route searches the current project for executable code.
If the registration, marketplace or handler cannot load, the command stays
silent and exits successfully. Restore the local marketplace and update the
plugin in that profile ([setup](setup.md#7-the-plugin)).

Wherever the `dodd` plugin is enabled:

- **In the workspace:** its `.claude/settings.json` enables the plugin.
- **In every other repository:** enable the plugin at user scope too, and set
  `DODD_HOME` for Claude Code. Both go in `~/.claude/settings.json`:

  ```json
  {
    "env": { "DODD_HOME": "<workspace folder>" },
    "extraKnownMarketplaces": {
      "dodd": { "source": { "source": "directory", "path": "<absolute core path>" } }
    },
    "enabledPlugins": { "dodd@dodd": true }
  }
  ```

  This also makes the `dodd:*` skills available in every session.
  `node <core>/ops/scripts/claude-sync.mjs --ws <workspace> --only attach` writes
  these keys from the workspace's `.claude/settings.json` (and a short everywhere
  text, so a session elsewhere knows where the lessons' paths are), for
  `~/.claude` or any `--claude-config-dir` ([attach.md](attach.md)).

## Capture: session logs, schema v2

New substantive logs can declare optional `friction-coverage` with `status`
(`complete`, `partial`, `unavailable`, `summary-only`), `reconciled` (boolean),
`unrecorded` (nonnegative count of known omitted events), and a required `note`.
Before marking complete, compare summary/learnings limitations, retries and user
corrections with the structured signals. An incomplete status, unreconciled
complete claim or known omitted events produces a warning. Invalid field values
are schema errors. Existing logs without this declaration remain valid; a
genuine observed-none session can have an empty signal list and complete,
reconciled coverage. No validator invents events from prose or missing telemetry.

`dodd:session-summary` writes `interaction-log.md` with `schema: 2` in its
frontmatter (and `session_id`, the key the session-start hook gives; older logs say `claude_session`). Its
`friction-signals` follow a fixed schema:

- **`type`:** one of `tooling-limit`, `wrong-direction`, `iteration-on-content`,
  `convention-mismatch`, `workaround`, `retry`, `assumption-fail`, `scope-creep`,
  `missed-agent-dispatch`, `user-correction`, `missing-context`.
- **`severity`:** `low`, `medium` or `high`.
- **Required:** `what`, `root-cause` and `improvement`.
- **`recurrence-of: <lesson id>`:** when the problem repeats a known lesson. Add
  `injected: true|false` when the session knows whether the lesson was in context
  *before* the problem. That overrides the fire-log join, which only knows the
  lesson fired somewhere in the session.
- **`lesson-candidate:`:** `title`, a `summary` of at most 240 characters,
  `category`, `severity`, optional `triggers` and `detail`, when it teaches
  something new.

A separate `lesson-candidates:` block holds candidates not tied to one signal.

### The lean log, schema 3

The default log is the session's `summary.md` itself with `schema: 3` in its
frontmatter (`type: session`, `date`, `session_id`). One fenced YAML block in it
holds the same `friction-signals` (and optional `improvement-candidates` and
`lesson-candidates`) with a lighter schema:

- **Required per signal:** `type` (the eleven above) and `what`.
- **Optional:** `severity` (low when left out), `root-cause`, `improvement`,
  `recurrence-of`, `injected`, `lesson-candidate`.
- **No block** means no friction; more than five signals is a warning.

Each session folder has one log: `interaction-log.md` when it exists (the full
log, written on request, whose `summary.md` then has no YAML block), else a
`schema: 3` `summary.md` (`listLogs` in `packages/lessons/src/logs.mjs`). The
intakes, `lessons.mjs logs` and content health read both the same way, so a
signal is never counted twice. A YAML block of more than 100,000 characters is
reported and skipped, in every kind of log.

Older logs (no `schema: 2` or `3`) are read tolerantly by the full validator.
Intake reports malformed YAML and invalid candidate/recurrence fields in every
source, including older logs, instead of silently discarding candidates. Check a log with `lessons.mjs logs --file <log>`; `/library/health`
lists v2 and v3 logs that fail.

### Session facts

What a session did is also recorded mechanically, with no LLM and nothing to
remember: `packages/lessons/src/facts.mjs` reads the transcript since the last
record and appends one JSON line to `<workspace>/.dodd/sessions/<session>/facts.jsonl`
(machine state, never committed; the read offset is in `facts.offset.json` beside it).
A record holds:

- `tools`, `skills` (Skill calls), `agents` (Agent/Task calls by type), each with counts;
- `errors` and `denied`: failed tool results and denied calls, as `{ tool, sig, n }`.
  The signature is the failure's first line ("Exit code N: <next line>" for a shell),
  with paths, ids and digits collapsed and credential shapes redacted (`secrets.mjs`);
- `retries` (the same tool with the same input twice in a row), `compactions`
  (trigger and size), and `lessons` (ids fired for the session since the last record).

The hooks write it (`collectFacts`). In Claude Code, `checkpoint-hook.mjs` does
it before a compaction (PreCompact), at the end of each turn (Stop) and at the end
of the session (SessionEnd). In Antigravity, `agy-hook.mjs` does it at Stop and,
throttled, after model calls (PostInvocation). In Codex, `codex-hook.mjs` does it at
PreCompact and Stop once `codex-sync` has installed the hooks and you trusted them in `/hooks` (docs/codex.md).
`node ops/scripts/lessons.mjs facts [--days 30] [--json]` adds them
up across sessions; `dodd:improve` reads that instead of raw transcripts. The
`lessons-intake` job offers a failure or a denial whose signature recurs in
`FACTS_MIN_SESSIONS` (3) sessions within 30 days as a lesson candidate (source
`facts`, with `triggers.tools` on that tool), at most three new ones a run, each
signature once.

### The pre-compaction checkpoint

A long session loses detail when the harness compacts its context. In Claude Code,
`plugins/dodd/hooks/checkpoint-hook.mjs` saves a checkpoint around each compaction
(`packages/lessons/src/checkpoint.mjs`):

- **PreCompact** prints a fixed instruction, which Claude Code uses for the
  compaction summary: keep decisions with reasons, files, branches and PRs changed,
  open items, ids, and the user's latest instruction. It then appends the session
  facts.
- **PostCompact** writes `<workspace>/.dodd/sessions/<session>/checkpoint.md`:
  - **Content:** the compaction summary (`compact_summary`, at most 8,000
    characters), plus the files edited, task ids and PR URLs from the transcript's
    tail, and the branch and worktree from the presence record.
  - **Frontmatter:** `session_id`, `harness`, `task`, the session's `home` (from
    `session-home.mjs`) and the number of compactions.
  - **Redaction:** tokens, credential values and email addresses are redacted.
  - **Size:** newest entry first; at most 3 entries and 12 KB.
- **SessionStart** after a compaction adds one line naming the checkpoint.

The checkpoint is local machine state and is never committed. `dodd:session-summary`
reads it before writing `summary.md` and folds in what still matters.

**Guarantees:** the hook never blocks or delays a compaction. It always exits 0,
never prints `decision` or `continue`, writes nothing to stderr, and stops itself
after 3 seconds. `DODD_CHECKPOINT=0` turns it off. Scheduled Claude jobs
(`DODD_LESSONS_STOP=0`) skip it too.

## The queue

The `lessons-intake` job (node, daily 07:30, on by default, free) reads three
kinds of input:

- interaction logs and improvement reports that changed since its last run. Logs
  are read from every mission's session folders (`missions/<m>/sessions/`). A report
  is any session folder's `report.md`, or a report in `ops-runs/dodd-improve-weekly/`
  (the weekly job) or `ops-runs/dodd-improve/` (`dodd:improve`);
- the auto-memory folder: Claude Code's `~/.claude/projects/<workspace path with
  every non-alphanumeric character as ->/memory`, or the `dodd-improve` module's
  `memoryDir`.

From them it puts into `<workspace>/.dodd/lessons/queue.json`:

- **candidates:** each `lesson-candidate`, and each feedback or reference memory
  Claude wrote after the job's first run;
- **recurrences:** each `recurrence-of`, with whether the lesson had been injected
  in that session (from the log's session id, `session_id` or an older key, and the fire log).

It never writes a lesson. Decisions happen on the dashboard's **Review** page
(`/review`), or with the CLI:

Both intake jobs retain valid entries from partially invalid sources and list
source-specific errors in their logs and the review pages. `lessons-intake`
treats invalid sources as a warning: it exits 0, prints a `warning: partial
intake` line, so one bad log does not mark the job broken. It exits nonzero only when the
run itself fails (no workspace, or the queue cannot be written).
`proposals-intake` still exits nonzero for a partial run, since its errors also
cover the GitHub issue lookup. Affected source portions remain retryable; missing summaries and
invalid lesson IDs require a deliberate source correction, not inferred text.
Unchanged successful sources are recognized by content digest, including edits
that preserve a file's timestamp. The first run after this update re-reads older
sources once to adopt their exact drafts without changing existing IDs or decisions.

Candidate identity includes its source and complete draft, rather than its array
position. Reordering entries preserves reviews; changing a draft creates a new
pending revision, with notices on the older and newer drafts when their source
and title match (lesson candidates; a proposals idea with the same source and title
is never queued again). Old decisions are retained. A changed title is a separate
candidate because intake cannot infer whether it is a rename or a different idea.
Recurrences are matched by source, lesson and event text rather than array position.

Intake keeps source provenance and the complete draft digest on every candidate.
It bounds recurring fact intake to three new candidates per run and uses the
30-day, three-session threshold for repeated failures. An edited lesson
candidate creates a pending revision linked to the prior decision; an edited
improvement idea in the proposals queue never does (the same source and title is
the same idea in any status, `docs/shipping.md`, "Ideas from sessions"). Similar ideas remain separate
with a duplicate hint, and invalid source portions remain retryable. Recurrence
records retain whether the lesson was injected, so escalation can distinguish a
lesson that fired from one that was unavailable.

Lessons load through the approval state: a change to what a lesson injects waits
for the user's click ("Approving lesson changes").

### How many candidates are offered: the weekly budget

A new candidate (from a log, a report, a memory, the session facts or
`lessons.mjs migrate`) is **collected** with its evidence first and **offered**
for a decision after. At most **5** new candidates are offered in any rolling
7 days. The rest are **deferred**: they wait in Review under **Held
back**, with everything the candidate carries, and are offered as places
free up. Nothing is deleted: a held-back candidate that expires (30 days after it was
collected) comes back on new evidence.

- **Order.** Reopened claims first, then new revisions of a decided candidate,
  then the claim seen in the most sessions, then the oldest, then the id.
- **Not counted.** A candidate that was pending before this change (it has no
  `admittedAt`) stays pending and does not use the budget. A revision of a
  candidate that still waits takes that candidate's status and clock.
- **Accept or Merge** on a held-back candidate in Review, or
  `lessons.mjs admit <cid>`, offers it over the budget first. It counts in the
  window like any offered candidate. `lessons.mjs queue --held` lists the held-back ones.
- **Settings** of the `dodd-improve` module: `maxNewPerWeek` (default 5) and
  `expiryDays` (default 30). A run that is not given them (`lessons.mjs intake`,
  `lessons.mjs migrate`) keeps the values the last job run recorded. `FACTS_MAX_NEW` (3 new facts candidates per run)
  stays as the inner cap.
- The budget applies to this queue only; the proposals queue offers every idea at once.

### Expiry and reopen

An offered candidate expires `expiryDays` (30) after it was offered, a held-back
one 30 days after it was collected. The item stays in the queue as closed history
(`expiredFrom` says which); `accepted`, `merged` and `rejected` decisions are
never changed by expiry. Candidates created before expiry existed have none.

An expired candidate **reopens** when evidence arrives that comes from a session
and a source none of its evidence has, and that is dated a later day than the
day it expired (the source's own date: evidence with no date never reopens an item; a
facts candidate: at least three sessions after it expired). It returns as
held back, first in line, with its evidence kept and the earlier expiry in
`history`; it needs budget like any candidate and gets a new expiry clock.
Reading the same source or session again never reopens it.

### One claim, many pieces of evidence

A candidate's **claim** is its category and its title, lower-cased, with every
run of other characters as one space. Every item keeps `evidence`: one entry
per source and draft (source, session, date, draft digest). A candidate from
another source with the same claim does **not** make a new item: it adds
evidence to the first one, and the intake log says so. What that does:

| The item that has the claim | What the new evidence does |
| --- | --- |
| waiting or held back | Added; the claim ranks higher in the order above. |
| accepted or merged | Added, and recorded as a recurrence of the lesson it became (the escalation ladder counts it). |
| rejected | Added; it stays rejected and is not offered again, and the page shows how often it came back. |
| expired | Added; it reopens when the rule above is met. |

Titles that are similar but not equal stay separate candidates with the duplicate
hint: intake does not guess. A queue from before this change gets its claim keys
and evidence once, on the first run, and a second run changes nothing.

Queue writers serialize the entire read/change/atomic-replace transaction under
`queue.json.lock`. Missing queues start empty; malformed or unsupported existing
queues stop the operation without overwriting the file. Back up and review the
state before restoring it. A competing writer waits up to ten seconds, then
reports a lock error; an interrupted lock is never stolen based on age. Confirm
the recorded PID is no longer writing before deliberately removing that lock.
This protects cooperating Dodd writers; independent file editors do not take it.

| Action | Effect |
| --- | --- |
| **Accept** (after editing the title, summary, id, category, severity, prompt keywords and tool regexes) | Writes `content/vault/lessons/<id>/README.md`, validated first |
| **Merge into** a lesson | Adds the candidate as a source of that lesson and re-verifies it |
| **Reject** | Keeps it in the queue as rejected, so it is not offered again |
| **Admit now** (a held-back candidate) | Offers it over the weekly budget |

New rejections also save a random opaque ID in the private queue row's
`rejectionOutcome.id`, alongside `decidedAt`. The decision and receipt are
written together under the queue lock. Retrying the CLI or dashboard rejection
reuses that ID and timestamp without rewriting the queue. Older rejected rows
remain unchanged and retain their existing already-decided error on retry;
there is no backfill. The receipt has no collection destination and does not
depend on `content.yaml`. A private state backup/restore carries it with the queue.

The CLI (`lessons.mjs reject`) and the dashboard also publish the shareable outcome of a
rejection that has a receipt: `content/outcomes/lesson/<receipt id>.md` with the candidate's
a short hash of the candidate's id only (the id of a scanned candidate holds its source path; no title, summary, detail or session), through the portable contract in
[state-outcomes.md](state-outcomes.md). It works on every file system (hard link, then an
exclusive-copy fallback), changes no lesson, approval or activation, and is saved after the
private rejection: if it cannot be written the rejection stands and repeating the same
rejection publishes it under the same ID. Rejections made before receipts existed have no
outcome.

Each candidate shows where it came from: the session log, report or memory file.
An open lesson lists its own file and its `sources:`, each with a button that copies
its path in the workspace.

**Suggestions.** `dodd:improve` leaves a suggestion on the candidates it reviewed:
`accept` (with the edited draft: title, summary, id, triggers including `input`
regexes, `detail`, a `guard`), `merge` (a lesson id, which may be the one another
candidate of the same cluster will create when accepted), `reject`, `tool-fix` (the
right answer is a code or config change, not a reminder) or `keep`, and why. Review
shows it with the texts it would change; `accept --use-suggestion` takes those texts.
A suggestion decides nothing; a decision removes it.

```bash
node ops/scripts/lessons.mjs suggest <cid> --action merge --target <lesson-id> --note "<why>"
node ops/scripts/lessons.mjs suggest --file suggestions.json --by "dodd:improve 2026-11-10"
node ops/scripts/lessons.mjs accept <cid> --use-suggestion      # accept with the suggested draft
```

**Memory as an inbox.** Accepting or merging a memory candidate turns the memory
file into a short pointer (`moved_to_lesson: <id>`) and removes its line from
`MEMORY.md`, which loads into every session in that folder; it adds one pointer
line to the index instead. The memories that existed before the first run are the
migration backlog, moved as they are touched (`lessons.mjs migrate memory`).
Structured logs from any harness are collected. Automatic memory discovery is
specifically Claude Code's folder, or one configured `memoryDir`; it does not
scan Codex memory. An eligible memory edited after its baseline becomes a new
reviewable revision. Accepting an older revision preserves the current memory
file if it has changed since collection and reports that it was not moved.

### A decision applies to what was shown

A page that lists a candidate, or an idea of a session, can bind the decision to
the item it shows. It takes `shownDigest(kind, item)` of the stored item (`@dodd/lessons`) and
sends it back as `expected`; accept, merge, reject and admit, and every decision on an
idea, take it. The digest covers everything the decision puts into effect, as it is
stored: the whole draft with `always`, `guard` and the triggers, the source, why it was
offered and whether a newer draft exists. Suggestions and evidence are left out, because no
decision writes them.

- The function that lists and the one that checks are the same one, and the check runs in the
  lock of the write (`queue.json.lock` of the lessons or of the ideas), on the item that is
  then written. Edits the owner makes in the form don't replace it: `expected` still stands
  for the stored item.
- A merge is also bound to what it goes into (`expectedInto`): the lesson's fields and text
  without `sources` and `last_verified`, which a merge writes itself, or the other idea with
  its status. A lesson's file has no lock of its own, so the comparison is made on the same
  text the edit is made on.
- When something differs, nothing is written and a `ShownStateError` says why: `changed`, or
  `decided` with the time. The dashboard's routes answer 409 with the same `reason`
  ([dashboard/review.md](dashboard/review.md)).
- An idea that became an issue or a task can still be marked as done. That is bound to the
  sent idea, with `shownDigest("sent-proposal", item)` as `expectedSent`: its text, its status
  and where it went.
- Without `expected` a decision takes the item as it is stored, as the command line does.

### The owner's notes

A note or reason is at most 800 characters (`NOTE_MAX`); a longer one is refused with a sentence
that says so, never cut. They are private, like the queue: the tracked outcome of a rejection
doesn't have them.

- **The reason of a rejection:** `decisionNote` on a candidate (`rejectCandidate`), `outcome.note`
  on an idea (`rejectProposal`). `decidedBy: "me"` stands beside the time when the owner clicked in
  the dashboard. Only its own route gives that, after its check of the request; the command line
  leaves it out. Rejecting a candidate again changes neither.
- **"Please change this"** (`askCandidateChanges`, `askProposalChanges`) decides nothing: the item
  waits as before, under the same digest. `changesAsked` holds the last note, its time and the
  digest of the version it is about (`shown`); `history` holds every one. Read it with
  `changesAskedOf(kind, item)`: it gives the note only while the item is still that version. When
  the candidate's source is edited, the revision reads as new, with the note in its history.
  Agents get the note from `lessons.mjs queue` and `proposals.mjs list` / `show`, which print it
  with the item while it waits, a held-back one's too; `dodd:improve` and `dodd:maintain` read those
  and answer it once. Merging another idea into one keeps its note when the note was about
  the current version.

**Needs you** in the brief (`dodd_brief`) shows:
- the number of candidates waiting;
- lessons that do not validate;
- one row per lesson that recurred after it was injected.

## Approving lesson changes

A lesson changes what every session is told, so a change to what it injects
waits for the user's click on the dashboard. Until then sessions get the last
approved version. Approval is recorded per machine in
`<workspace>/.dodd/lessons/activations.json`.

**What needs approval.** A lesson's activation fields: `title`, `summary`,
`category`, `status`, `superseded_by`, `severity`, `always`, `guard` and
`triggers`. The approval is bound to the SHA-256 of those fields' canonical JSON,
not to the file's bytes. So the body, `sources`, `last_verified`, `tags`,
`created` and line endings change without approval, and **Mark verified**, merge, the
related-link and move rewrites never need one and never approve anything. The
agent reads the body itself, so a body edit is live at once (an accepted
limitation for now).

**What waits, and what is served meanwhile:**

| Change | Until it is approved |
| --- | --- |
| A new lesson folder | Not injected. |
| Changed activation fields | The approved fields are injected, with the file's current body, sources and dates. |
| A file whose fields no longer validate | The approved version is injected; `validate` reports the file's errors, and it cannot be approved until they are fixed. |
| A deleted lesson | The approved version stays active until the removal is approved. |
| A renamed folder | The old id stays active (pending removal); the new one waits as new. |

**Approving.** Review (`/review?kind=lesson`) lists each waiting change with the approved and current value of every field
that differs, both digests and **Approve** (or **Approve
removal**). The page posts `POST /api/lessons/<id>` with `{ action: "approve",
expectedCurrentDigest, expectedApprovedDigest, confirmed: true }`. The route
accepts it only from the dashboard page itself: an `Origin` whose host is the
request's `Host` and `Sec-Fetch-Site: same-origin`, else 403. A lesson that
changed since the page loaded is 409 with nothing written; approving what is
already approved returns `alreadyApproved` and keeps the first `approvedAt`.
Writes take the lesson queue's lock, so two approvals at once both land. Behind
a remote-access pack the same click works from another device: its gateway checks
the public `Origin`, then rewrites `Origin` and `Host` together to the loopback
address and passes `Sec-Fetch-Site` through.

There is no CLI or MCP approve. `lessons.mjs approve [id]` writes nothing: it
opens the lesson changes in Review in the browser (`dodd.mjs open --path`), starting the
dashboard first if needed. `--print`, or `DODD_NO_BROWSER=1` in the environment,
only prints the page. Self-tests and the CI runners set the variable; agent
shells do not, so the tool guard blocks an agent's `lessons.mjs approve`
without `--print` or `dodd.mjs open` without `--plan`, and session start tells
agents to print the link and give it to the user. `lessons.mjs pending` lists
what waits.

**Who approves what at once.** **Accept** in Review approves the new
lesson in the same request; an escalation button applies and approves the rung,
and refuses (409) while the lesson has a change waiting. The same actions from
the CLI, a script or an agent write the file and leave the change pending, and
the CLI says so.

**Where it shows.** Review and its number in the menu, a line above the Lessons list, a row under Needs you in the brief, one session-start
line naming what waits, and `doctor.mjs` (`lesson approval`).

**The first approval on a machine** (owner decision 2026-12-09: one click, fail
closed). With no approval state on this machine (`.dodd/lessons/activations.json`
absent: never approved here, a fresh clone, a second machine, or the state was
lost in any way, a deleted `.dodd` or `git clean -fdx` included) **no lesson is
injected**, guards included. Session start says lessons are paused until the
user approves the current set, tells agents to give the user the link
(`lessons.mjs approve --print`) and never to open it, and the brief and `doctor`
say so too. Nothing approves by itself: `upgrade`, `migrate --apply --yes` and
`doctor` only report what the first approval would do and write nothing.

Review then shows a notice with **Approve current set**: the set it approves (each
lesson's id, title and digest), as committed at git `HEAD`, or as the current
files in a workspace that is not in git. A lesson whose working file differs
from `HEAD` is approved as committed, and its working change then waits. A
lesson with no committed version (never committed, or the workspace sits inside
a larger repository that does not hold it) stays pending and is not injected; a
lesson over 64 KB is withheld. When a lesson waits only because it isn't
committed, such as one that was just accepted, the notice names the two steps
left: approve the set, then approve that lesson (with one such lesson its page
opens after the first). Neither needs a commit. The button posts `POST
/api/lessons` with `{ action: "approve-current", expected: { <id>: <digest> },
confirmed: true }`: a same-origin browser request only (403 otherwise), 409 when
the set on disk is not exactly what the page showed (nothing written) or when
lessons are already approved here. The same action is the recovery after the
state was damaged: it keeps the damaged file beside the new one as
`activations.json.damaged-<time>`. Restoring `.dodd/lessons/` from a backup
(`state-layout.mjs` backs it up whole) brings the approvals back as they were.

While lessons are paused, the lessons-intake job still counts a `recurrence-of`
for a lesson on disk.

**The guard.** The tool hook blocks an agent's call that reaches the
approval state, posts to the lessons approve route, or opens the user's browser.
It is a speed bump, not the boundary: with no approval state nothing is served,
so getting past it can at worst pause lessons, or needs deliberate forging.

**What it answers** (`plugins/dodd/hooks/guard-answers.mjs`). A block names what is
protected and the right way to change it, quotes the words that stopped the call
(`Stopped by: "..."`), and says that the call is not to be done in another way. When the
name only stands in a text, the way is to write the file with Write or Edit and to read
with Read or Grep. The user is asked only about these commands, each exactly in this form:

| Command | What it does |
| --- | --- |
| `dodd packs lock --write --expected-plan <planId> ...` | writes the pack lock |
| `dodd packs trust <owner>/<repo> --write --expected-plan <planId> ...` | trusts a pack source |
| `dodd pack-grant tool\|task\|revoke-tool\|revoke-task ... --yes --confirm <planId>` | changes what a pack may do |
| `node <core>/ops/scripts/state-backup.mjs restore <backup> --ws <workspace>` | restores a private backup with its approvals |
| `gh pr merge <number> --repo <owner>/<name> --merge` | during a release hold: into `main`, or into `stage` by the session that prepares the release ("Merges during a release" in [tasks-and-mcp.md](tasks-and-mcp.md)) |

`dodd` may also be `node <core>/ops/scripts/dodd.mjs`. Such a command stands alone in its
call: no `cd` before it, no other command, redirect, variable, substitution or line break,
and only options of the command itself (not `--core`). Several `pack-grant` commands may be
joined with `&&`. Any other form is blocked, and the block says how to run it. The question
shows the whole command, its folder and a short code of the call, so an answer that the
harness remembers for the session does not fit another command. Codex can't ask, so there
the command is blocked and the user runs it in a terminal.

Two kinds of calls pass although they name something protected: the text of a message to
another T3 thread (the message, task, prompt or title of T3's own tools; that thread's calls
go through the guard themselves), and `node <core>/ops/scripts/commit-content.mjs --paths
dodd.packs.lock.json` alone with at most a `--message`, which commits the lock as it is.
A lesson with `guard: ask` still asks.

It blocks:

- a shell command (Bash, PowerShell), segment by segment (split at `;`, `&&`,
  `||`, `|` and new lines outside quotes, so `grep -E "a|b"` is one segment),
  after removing shell quotes, with message arguments left out (`-m`, `-am`,
  `-b`, `--message`, `--body`, `--title`, `--notes`, `echo`, `printf`, and
  their `"$(cat <<'EOF' ...)"` form; other here-docs stay, since they run), when a segment names a path under `.dodd/lessons` (either
  slash, or a glob such as `.dodd/*` or `.dodd/les*`; the folder may also be a
  glob that can spell it, such as `.dod?` or `.d*`, or its short name `DODD~1`), `activations.json` or
  `activations*`, the short name `ACTIVA~1`, or the approval code by name
  (`approveLesson`, `approveCurrentLessons`, `createBaseline`, the lessons
  `activation.mjs` (not `ops/scripts/activation.mjs`), `baseline-git.mjs`), unless that segment only reads (`ls`, `cat`, `grep`,
  `git log`, ... with no output redirection);
- such a name anywhere in a command that uses `$(`, backticks, a here-doc,
  `xargs`, or a pipe into `sh`, `bash`, `cmd`, `powershell`, `iex`, `rm`, `ri`,
  `del` or `Remove-Item`; and `cd` into `.dodd/lessons` followed by anything that
  is not a read;
- `/api/lessons` (with or without a trailing slash) together with `approve` or
  `rebaseline`;
- a command that opens the user's browser: `lessons.mjs approve` without
  `--print`, `dodd.mjs open` without `--plan` (unless the command itself starts
  with the assignment `DODD_NO_BROWSER=1`), `open.bat`, `open.sh`, or
  `Start-Process`, `start`, `xdg-open`, `explorer`, `open`, `wslview` with a URL on
  this machine's dashboard (any loopback port). A segment that only reads (a
  `grep` or `rg` whose pattern names `dodd.mjs open`) doesn't count, unless it
  can run a command: a backtick, `&` or `(` (`$( )`, `<( )`, PowerShell `( )`), a
  leading assignment (`GIT_PAGER=`), `sed`, `rg --pre`, `sort --compress-program`
  or `git grep -O` (a pager glued onto `-O` is read as its own command);
- a file edit (Edit, Write, MultiEdit, Antigravity's
  `edit_file`, `multi_edit_file` and `write_file`, which `agy-hook.mjs` maps to
  them, and each file a Codex `apply_patch` adds, updates, deletes or moves to,
  which `codex-hook.mjs` maps to Write or Edit) whose target is under
  `.dodd/lessons/`, resolved through `..`, symlinks
  and junctions, at any length, and case-insensitively on Windows and macOS; a
  path that cannot be resolved is blocked. Only the target counts: a report or note
  that mentions the files is not stopped;
- an MCP call with any single-line string argument, at any depth, that resolves
  there, or that names the approve route with an approve; and a browser tool
  (Playwright, a preview or browser MCP) whose arguments name `/library/lessons`
  or `/api/lessons`, after percent-decoding.

**How a shell command is read** (`plugins/dodd/hooks/guard-shell.mjs`). Besides the
command as it stands, the guard judges:

- its text with plain variables and the values of a `for` loop filled in. A name that the
  command sets itself (`DODD_HOME`, `HOME`) has that value, and a new temporary folder is
  outside;
- the commands inside it: in `$( )` and backticks, also in a message or an `echo`, and a
  text that a shell gets as a string, a here-document or through a pipe. `watch '<command>'`
  counts as such a string, and so does a command that Python or Node code starts with a text or
  a list that is written out (`subprocess.run([...])`, `execSync('...')`), unless the call
  names its folder. Text that is only saved, printed or committed is none;
- the words of a here-document that feeds `xargs` or a `while read` loop, as if they stood in
  the command;
- the paths it writes, moves or deletes, from the folder it is in at that step (`cd`
  included), also by a wildcard, and the files that a patch in a here-document changes. A program such as `timeout`, `sudo` or `npx` is skipped, and
  the one behind it counts;
- each block of a PowerShell command, also when it is written on one line, and each name of a
  list with commas;
- a request to an approval route whose content is in a file or a variable, as if it held
  the approval.

What is protected as a whole (`.dodd` itself, its protected parts, the installed Dodd, the
settings files below) is judged the other way round: a step that names it is stopped unless
its program is known to be harmless. Reading, copying or packing from it, git's reading
commands and Dodd's own commands are, as long as no option makes them write. A script that is
run is not looked into, but code that stands in the command is: behind `-c` or `-e`, or in a
here-document for Python or Node. When a command
is too long or nested too deep to be read to its end, it is stopped if it names protected
state, or deletes something and names `.dodd`.

**The whole `.dodd` folder** is never deleted, moved or overwritten, also not from a folder
above it, by a wildcard, `git clean -fdx` or `git stash --all`. One file or folder in it that
is not protected stays free. The user's answers (`.dodd/decisions/`) and the reports of
problems (`.dodd/feedback/`) are not written by hand, and an agent doesn't send an answer to
`/api/decisions/...` or `/api/rounds/...`: `decision_ask` and `feedback_report` are the ways.
In the same way `/api/projects/<key>/settings` takes only the user's own Save on the project's
page. Reading all of them stays free.

**The installed Dodd** (`plugins/dodd/hooks/guard-program.mjs`) changes only by an update:
`dodd-core`, the packs and `versions/` beside the workspace, and the copy of the plugin that a
harness keeps. Reading it is free, and so is a checkout of its own inside it, such as a
worktree. In the settings of Claude Code and in Codex's `hooks.json`, the part that switches
Dodd's hooks on is the user's: `disableAllHooks`, the `DODD_*` variables, the entries of the
Dodd plugin and of its hooks. An edit of any other setting passes. Where the new text can't be
compared, the edit of such a file is blocked: in a shell, and in Codex or Antigravity when the
call doesn't hold the text. `versions/` counts only when a release of Dodd is in it.

The same guard covers applying a knowledge update, which only the user does on
the dashboard review page (docs/project-context.md, "Deliberate knowledge
updates"). It blocks the same kinds of call against `.dodd/knowledge-updates/`
(short name `KNOWLE~1`), the apply code by name (`applyUpdate`,
`applyRelatedUpdate`, `ownerClick`), `/api/knowledge-updates` together with
`apply` or `decline`, the old MCP tool `knowledge_apply_update` under any server prefix, and
a browser tool on `/api/knowledge-updates`. A browser tool on Review is blocked as on the
Lessons pages: `/review` with any query, and the addresses under it, the ones it had before
included, `/library/proposals`, and the routes behind the buttons of Review and the answers to
questions. Other pages and
files with "review" in their name (`/reviews`, `components/review/`) are not.

It also covers protected activation ([activation.md](activation.md)): a path under
`.dodd/activation/` (short name `ACTIVA~1`), the approve code by name (`approveGroup`,
`approveCurrentGroups`, `approveRestore`) and the `packages/activation` path, `/api/activation`
together with `approve`, a browser tool on `/api/activation`,
`activation.mjs approve` without `--print`, and `state-backup restore` (a restore brings back
the approvals the backup holds). Requesting a restore (`request-restore`) and every read stay
free. The same gaps apply as below.

A literal Bash source search can mention an approval route and the action
together. This exception covers only chains of grep, head, ls and cd with
literal arguments and optional stderr to the null device. Mixed commands,
substitutions, other redirects and scripts retain the route check. Relative
removal of the state folder after changing directories is blocked unless the
disposable-file rule below establishes a safe target.

Pack switch labels in a Stitch design submission's prompt are design copy.
Other fields, browser clicks, API routes and approval pages stay guarded.

For source edits, use the editor or a patch. For commit and PR text with
command examples, prepare a file and use `git commit -F` or `--body-file`.
Shell code in a here-document can run commands, so the guard still checks it.
For a queue, a direct file read avoids executing an inline interpreter.
The [dashboard test runner](dashboard/tests.md#end-to-end-suite) can prepare
example data without hand-editing state.

**Commands that only read files or name something in a text** (owner decision Q82).
In Claude Code's Bash, a protected name doesn't stop the call when the whole command has one of
these shapes. Anything that doesn't fit exactly, or can't be read with certainty, is
blocked, and every other check still runs. Codex and Antigravity have no such exception: their
hooks name every shell Bash, PowerShell too.

- **`dodd open` in the text** of a here-document with a quoted end word (`<<'EOF'`)
  that is saved with `cat >` or handed to Node, when no shell, package script or
  program given by its path stands in the same command.
- **The grant source:** the command only reads `pack-grant-cli.ts`, its self-test or
  `pack-grant.mjs`, and has no `yes` or `confirm`. Running one of them is another matter (below).
- **The folder `packages/activation`** in a list of packages or as its `package.json`,
  without an approve, a restore or its source.

For the last two, the command has at most 4000 characters. A variable counts when the
first steps of a read set it to a plain value (`S=C:/notes; ...`).

The guard also covers pack grants (owner decision Q58: agents don't grant themselves
tools). It blocks the same kinds of call against the grant store
`.dodd/pack-grants.json` and its lock `.dodd/locks/pack-grants.lock` (globs and the
short name `PACK-G~1` included), and `dodd pack-grant` (or `pack-grant.mjs`,
`pack-grant-cli.ts`) when the command has a word with `yes` or `confirm` in it, or
is not literal in the sense below, so `--yes` could be built at run time. A
preview and `list` pass, and the exact command of the table above asks. Through an MCP tool,
a single-line argument that names `pack-grant` together with a yes or a confirm is blocked.

It also covers the pack lock and the pack trust record: writing, moving or deleting
`dodd.packs.lock.json` or `dodd.packs.trust.json`, and `dodd packs lock` or
`dodd packs trust` with `--write`, in any order of their options (through an MCP
tool: in a single-line argument). In a shell command, the preview, reading either
file and `dodd packs untrust` pass; an MCP argument that is the path of either
file is blocked. A block names every reason that applies, each once, as far as they fit (after the
first one, a file counts by its path as written). The
guard answers in time on long commands: a call longer than 4000 characters that can't
be checked within 4.5 seconds is blocked. A command longer than 300,000 characters is read without
the here-documents it only saves. If it is still longer than that, it is stopped as soon as it names `.dodd`,
the installed Dodd or a settings file, and in the git guard when it names a git or gh command that changes
something. A hook that runs into its time limit (10 seconds, 15 in Codex) gives no answer, so the whole check of a
command longer than 4000 characters has a clock of 7 seconds, and without an answer by then the command is blocked
(`guard-clock.mjs`; `DODD_GUARD_CLOCK_MS` makes it shorter, for the self-tests). Once a first reason is found, it looks for more for
one second at most. A long call that names the trust record names it
first, a read included.

**Disposable copies are free** (owner decision Q53). The state checks above stop
only what reaches the live workspace (`DODD_HOME`, else the workspace found from the
session folder). A shell command on a temp or worktree copy passes only in
one fixed, literal shape; anything else is blocked:

- each segment (split at `&&`, `||`, `;` and new lines) runs one of `cd`, `rm`,
  `rmdir`, `mkdir`, `touch`, `cp`, `mv`, `ls`, `cat`, `echo`, `Remove-Item`,
  `Copy-Item` or `Move-Item`. Interpreters (`node -e`, `python -c`, `bash -c`,
  `pwsh -Command`), `sed`, `find`, `ln` and any other program never get relief;
- every word is literal: letters, digits and `_ . / : = + -` (and `\` in
  Windows PowerShell). So no variable, substitution, quote, escape, glob, brace,
  `~`, comma, `@`, `#`, `&`, `|` or `<`. A `:` appears only as a drive (`C:/`),
  and no path has `..` or a name ending in a dot. Options are bare (`-rf`,
  `--force`, `--`), never `--opt=value`, and `cp`/`mv` options never hold
  `t`, `T` or `S` (which take a glued value). The path's drive must resolve;
- every path resolves, through junctions, symlinks, 8.3 names and case, under the
  OS temp folder or a `.wt` folder, and neither inside nor above the live
  workspace. A relative path needs a known folder: an absolute `cd` earlier in a
  chain joined only by `&&`, or Claude Code's session folder. Codex and
  Antigravity may run a call in another folder, so there only absolute paths
  count. On Windows a path starting with `/` or `\` (MSYS, UNC) is blocked;
- with `cp` or `mv` (which can move a link), the command has no other segment
  but `cd`. The approval and apply code by name (lessons, knowledge updates and
  activation) is always blocked.

`dodd pack-grant ... --yes` passes without a question only as one literal dispatcher call
(`dodd` or `node <core>/ops/scripts/dodd.mjs`) with exactly one `--ws <folder>`
that passes the same path rule, no `--core` and no `--`. File edits and MCP arguments
already resolve their target against the live workspace. Tests:
`node plugins/dodd/hooks/guard-forms.selftest.mjs` (each row for the three harnesses) and
`node plugins/dodd/hooks/guard-relief.selftest.mjs` (CI runs both), including
every bypass the council found in #337 and #340.

It is built in, not a lesson, so it holds when the store is empty or damaged.
These gaps are **accepted for v0.50** (owner decision 2026-12-09); with
fail-closed approval they can at worst pause lessons, or require deliberate
forging:

- shell tricks the patterns do not see: an alias, a path or a command built at run
  time, other indirection;
- a script that imports the approval code, or a script written to a file and
  then run (the guard sees only the run command);
- browser automation that reaches the Approve button by clicking through from
  another page (only a navigation or script that names the lessons pages is blocked);
- a Codex session whose Dodd hooks are not installed by `codex-sync` and trusted
  in `/hooks` (docs/codex.md, "The hooks piece"): it runs no tool hook, so its
  agent can edit `activations.json` or `.dodd/activation/` directly, and it reads
  `<workspace>/.agents/skills` itself. With them, Codex cannot ask, so
  each ask of this guard is a deny there;
- a process running as the same user that writes the files directly, or that
  forges the browser headers the approve route checks.

The approve routes' same-origin check binds approval to the dashboard page, not
to a person; it also requires the request's `Host` to be one the dashboard
trusts (loopback, or `DODD_TRUSTED_HOSTS`), even with `DODD_ALLOW_REMOTE_WRITES=1`,
so a DNS-rebinding page cannot pass it. Protected approvals are meant to be
human-only; a stronger local owner check may follow as a separate package.

**Failure.** The hooks always exit 0; activation fails closed:

- no `activations.json`: no lesson is injected (above);
- a damaged `activations.json` (not JSON, wrong version or shape): no lesson is
  injected, guards included; session start says so once, `validate`, `health`
  and `doctor` report one problem, approving one by one refuses, and the
  migration reports it and writes nothing. A person approves the current set
  again in Review; the damaged file is kept for review. A read that
  fails with `EBUSY`, `EPERM`, `EACCES` or `EAGAIN` (Windows while another process
  replaces the file) is retried a few times before the state counts as damaged;
- a damaged record for one lesson (its fields do not match their digest): that
  lesson is withheld and listed as a problem; approving it again replaces the record;
- a lesson file over 64 KB cannot be approved: a new one is withheld as
  `too-large`.

Session start words the waiting changes by kind: a change uses the last approved
version, a removal stays active until approved, a new lesson is not injected, a
damaged record and a too-large lesson are withheld.

**The cache cannot change what is served.** `.dodd/lessons/index.json` holds only
the parse of the current lesson files, keyed by each file's mtime and size.
`loadLessons` reads the approval state on every call and works out what is
served from the parse and the state. A forged cache entry whose activation
fields do not match the approved digest makes the approved record served, and a
lesson missing from the cache is still served from its approval. Validation runs
on every call as well.

**Escalation.** The dashboard's escalate button passes the digest of the lesson
the person saw; the escalation is refused (`stale`, nothing written) if the file
changed since. After the write it is approved only when the result is exactly
the escalated version of what the person saw; a concurrent edit stays pending.

**Rolling back the core.** A stage build that has the version-1 store from
#233 but not this change reads version 2 of `activations.json` as damaged and
injects no lessons, guards included. Released cores from before #233 do not read
the file and load lessons from their files without review. To roll back to
either safely, stop the dashboard, move `.dodd/lessons/activations.json` aside (keep
it), then start the older core; move it back before you upgrade again.

Not covered yet (planned for 5.2): approving the body, workspace-authored skills,
pinning the `profiles/*.yaml` verify commands, restoring an earlier approved
version, and an approval record that travels between machines. Claude Code and
Antigravity (through `agy-hook.mjs`, which runs this hook and maps its tools to
Bash, Edit and Write) and Codex (through `codex-hook.mjs`, once its hooks are
trusted: Bash and MCP calls as they are, each `apply_patch` file as Edit or
Write) get lessons through the approval state, the built-in guard included.

## Escalation

A lesson that keeps failing moves up the ladder of how it is delivered:

| Rung | Delivery |
| --- | --- |
| 1 | indexed only (no trigger) |
| 2 | prompt trigger |
| 3 | tool trigger |
| 4 | always on |
| 5 | guard: the tool call is gated |

The Lessons page (**Recurring**), `lessons.mjs escalations` and the monthly
`maintenance-review` report propose the next rung:

- **It recurred after it was injected:** the reminder was not enough. Go to
  always on, then to a guard (which needs a tool trigger).
- **It recurred twice without being injected:** its triggers miss. Add prompt
  keywords or a tool regex.

Rungs 4 and 5 apply in one click (**Give it to every session**, **Ask before matching tool calls**). Rungs 2 and 3 need new triggers,
so you edit the file. Only recurrences recorded after the last escalation count.

## Knowledge health

The Library's Health page (`/library/health`) and the monthly
`maintenance-review` report check whether what sessions learn from is still
true, findable and loadable.

- **Lessons:** validation errors; not verified for 90 days; sources that no
  longer resolve; `superseded_by` pointing nowhere; duplicate titles.
- **Known issues:** rows still `open` in `known-issues/README.md` but not seen
  for 90 days.
- **Session logs:** v2 and v3 logs failing their schemas, with counts by version.
- **Vault sources:** `sources:` on vault items that no longer resolve.
- **Loaded into every session:**
  - `CLAUDE.md` and its `@` imports, with sizes and whether external imports are
    approved;
  - `MEMORY.md` against its 200-line / 25 KB load limit;
  - the always-loaded total (the report only).

## The monthly maintenance review

Knowledge health says what is broken. The maintenance review also says what has piled up or gone stale since the last review, so it can be decided. It has two parts.

**The `maintenance-review` job** (module `dodd-improve`): node, free, on by default, the 1st of each month at 09:30. It is read-only. It writes `content/ops-runs/maintenance-review/YYYY-MM/YYYY-MM-DD-maintenance-review.md` and the same findings as `.json` beside it. Run it by hand with `node ops/scripts/lessons.mjs review` (`--json`, `--days N`, `--no-gh`). Its findings:

- **Lessons:**
  - tool triggers that never fire: a lesson that isn't a guard, anchored to Edit, Write or MultiEdit, which run guards only;
  - broad tool triggers: Bash, PowerShell or WebFetch with no `input`, which crowd the 800-character cap;
  - lessons that fire in more than half of the last 30 days' sessions;
  - lessons that never fired in the window;
  - recurring lessons with a proposed escalation;
  - knowledge health's lesson findings;
  - the most injected lessons, with guard denies and asks.

  `lessons.mjs validate` warns on the first two too.
- **The lesson queue:**
  - candidates an existing lesson may already cover (most title words in common);
  - near-duplicate candidates;
  - memory candidates whose file is gone;
  - drafts whose triggers can never fire;
  - candidates waiting longer than the window.
- **Proposals:**
  - ideas sent to a task that is now done or dropped;
  - ideas sent to an issue that is now closed: checked as the Proposals gh account, strict, best effort;
  - near-duplicate ideas;
  - counts.
- **Project knowledge,** from the project-context review (`validate.ts --detail`, [project-context.md](project-context.md)):
  - projects without a purpose in `project-context.yaml`;
  - projects with open tasks but no sources (the default project excepted);
  - listed sources that are missing;
  - missions with sessions in the window but no `project:` tag.
- **Stale content:**
  - the stale phrases in `modules.dodd-improve.config.staleMarkers`, plus the core's old `missions/active|complete|on-hold/` layout. They are searched in the active lessons, `vault/learnings/`, the listed sources, and the mission and project READMEs;
  - backticked content paths in those files that no longer resolve;
  - memory `[[links]]` that name neither a memory file nor a lesson.
- **Knowledge health:** stale open known issues, session log validation, unresolved
  vault sources, missing or unapproved instruction imports and instruction load.
- **Cleanup candidates,** never deleted:
  - backups in `.dodd/backups/` older than the window;
  - session folders without a `summary.md` (or a `report.md`);
  - item folders without a `README.md`;
  - empty folders;
  - files over 5 MB.

The window is `modules.dodd-improve.config.reviewDays` (default 60).

**`dodd:maintain`** is the judgment pass.

- **What it reads:** the job's JSON report. It audits what was flagged and what changed since the previous review, using read-only subagents for a large scope; the whole store only when you ask.
- **What it checks by hand:** anything irreversible, before it is applied.
- **What it leaves:** a suggestion on every queued item, and drafts of the knowledge corrections.
- **What it changes:** only what you agree to, with the installed core. It writes `content/ops-runs/dodd-maintain/YYYY-MM/YYYY-MM-DD-dodd-maintain.md`.

`dodd:improve` stays the session-log review: it turns new friction into candidates and suggests on what it touched.

## Source citations

Lessons and vault items cite where their knowledge came from in `sources:`. The
shape is borrowed from OKF v0.2, without its tooling:

```yaml
sources:
  - missions/<m>/sessions/<s>/learnings.md                # a content path (relative to content/)
  - "vault/learnings/known-issues/README.md (KI-036)"     # a path, then a note
  - "[[2026-06-12-mcamp-drip-delayed-node-not-firing]]"   # a wiki-link
  - https://example.com/spec                              # a URL: shown, never fetched
  - "memory: feedback_x"                                  # free text: shown, not checked
  - { path: missions/<m>/sessions/<s>/learnings.md, lines: "85-94", digest: "sha256:<hex>", note: "..." }
```

- **Paths** resolve under `content/` only.
- **`lines`** is checked against the file's length.
- **A `digest`** (from `lessons.mjs cite <path> [--lines a-b]`) makes a later edit
  of the source show as "changed since cited".

An open document in the Library lists its **Sources** (each opens its item, and
problems are named) and **Cited by** (the lessons and vault items that cite this
one). Capture adds `sources: []` to new learnings, decisions and lessons.

## Moving the old knowledge in

The two registries (`known-issues/README.md`, `mcp-integration-gotchas/README.md`)
and the feedback and reference memories move into lessons gradually, as they are
touched, not in bulk:

```bash
node ops/scripts/lessons.mjs migrate ki KI-036
node ops/scripts/lessons.mjs migrate gotcha "JQL queries returning"
node ops/scripts/lessons.mjs migrate memory feedback_teamcity_rest_auth.md
```

Each queues a candidate with a draft: accept it in Review, or merge it into a
lesson that already covers it. `lessons.mjs accept` takes another summary
(`--summary`) and other triggers (`--prompt`, `--draft-file`). A known
issue keeps its row as the record of the bug; the lesson is what sessions get.

`node ops/scripts/lessons.mjs migrate coverage` (`--json` for the data) says how
far the move has come: which known-issues rows and gotchas sections a lesson cites
in its `sources:` (as `migrate` writes them) and which none does. The two READMEs
can be generated from lessons only once nothing is left uncovered; until then a
generated file would drop rows, so they stay hand-maintained.

## The CLI

```bash
node ops/scripts/lessons.mjs validate            # exit 1 on any error
node ops/scripts/lessons.mjs list
node ops/scripts/lessons.mjs match --prompt "consumer lag on the analytics topic"
node ops/scripts/lessons.mjs match --tool Bash --input "cat <<'EOF'"
node ops/scripts/lessons.mjs match               # the session-start set
node ops/scripts/lessons.mjs stats --days 14     # injections per lesson; which never fired
node ops/scripts/lessons.mjs verify <id>         # last_verified = today
node ops/scripts/lessons.mjs intake              # what lessons-intake does, once
node ops/scripts/lessons.mjs queue [--all|--held]  # pending ones, and held-back ones with a note of yours; --held: all the weekly budget holds back
node ops/scripts/lessons.mjs admit <cid>         # offer a held-back candidate now, over the budget
node ops/scripts/lessons.mjs accept <cid> [--id x] [--summary s] [--severity s] [--prompt "a,b"] [--portable]
node ops/scripts/lessons.mjs accept <cid> --draft-file edits.json  # any draft field: triggers.input, detail, guard
node ops/scripts/lessons.mjs accept <cid> --use-suggestion
node ops/scripts/lessons.mjs merge <cid> <id>
node ops/scripts/lessons.mjs reject <cid>
node ops/scripts/lessons.mjs suggest <cid> --action <a> [--target <id>] --note <why> | --clear
node ops/scripts/lessons.mjs suggest --file <suggestions.json> [--by <who>]
node ops/scripts/lessons.mjs escalations
node ops/scripts/lessons.mjs escalate <id> <4|5>     # from the CLI the change waits for approval
node ops/scripts/lessons.mjs pending             # lesson changes waiting for approval (read-only)
node ops/scripts/lessons.mjs approve [id] [--print]   # opens Review; writes nothing
node ops/scripts/lessons.mjs migrate ki|gotcha|memory <what>
node ops/scripts/lessons.mjs logs [--all] [--file <log>]
node ops/scripts/lessons.mjs health [--json]
node ops/scripts/lessons.mjs review [--json] [--days N] [--no-gh]   # the monthly maintenance review, read-only
node ops/scripts/lessons.mjs imports             # exit 1 when CLAUDE.md external @-imports are not approved
node ops/scripts/lessons.mjs cite <content-path> [--lines a-b]
node ops/scripts/lessons.mjs export --portable --out <dir>
```

All commands take `--ws <workspace>`. Without it they use `DODD_HOME`, then the
nearest workspace above the current folder.

**`export`** copies only `status: active` lessons marked `portable: true`. It
replaces their `sources` with a note, because the sessions they cite stay behind,
and it empties `recurrences`. The body is copied as is: run the leak scan over the
output (`git init` it, then `leak-scan.mjs --root <dir>`) before it leaves the
machine.

## Machine state

Everything in `.dodd/lessons/` can be rebuilt except the queue's decisions and
the fire log.

| Path | What | Safe to delete? |
| --- | --- | --- |
| `index.json` | The parse of each lesson file, keyed by its mtime and size; what is served is worked out from it and `activations.json` on every call | Yes |
| `sessions/<session>--<agent>.json` | Lessons already injected, the start time, Stop flags; pruned after 7 days | Yes |
| `fired.jsonl` | The injection log | Yes, but it is the record of what fired |
| `queue.json` | Candidates and their decisions (including private rejection receipts), recurrences, escalations, the memory baseline | No: rejected candidates would be offered again, and recurrence counts lost |
| `activations.json` | The approved activation fields of each lesson, per machine ("Approving lesson changes") | No: without it no lesson is injected until a person approves the current set on the dashboard again |

## Writing good lessons

- **One problem per lesson, with a narrow trigger.** Lessons that fire at the
  moment they apply have stuck. Broad always-on rules have recurred anyway, so
  keep `always: true` for a handful.
- **A summary that works on its own,** in one sentence: the symptom and the fix.
- **Sources** that point at the sessions it came from, so it can be checked later.
- **Keep it current:** press **Mark verified** (or `lessons.mjs verify`) when you
  confirm a lesson still holds, and set `status: superseded` with `superseded_by`
  rather than deleting.
- **Mark it `portable: true`** only when it holds no org or personal detail, so it
  can go to another workspace.
