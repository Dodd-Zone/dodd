# Lessons

A lesson is one thing that sessions should know: a tool's quirk, the usual cause of a fault, a way you want things done. Dodd shows it to Claude Code,
Codex and Antigravity at the moment it fits (Antigravity: before tool calls only guards). You decide what becomes one.

```text
session ──> its log ──> lessons-intake (daily, free) ──> Review: Accept · Merge · Reject
   ^                                                          │
   └───────────── the hooks show it <── content/vault/lessons/<id>/README.md
```

## The lesson format

One folder per lesson, `content/vault/lessons/<id>/README.md`:

```yaml
---
type: lesson
id: shell-multiline-write-file      # the folder's name
title: Multi-line scripts go in a file, not a heredoc
summary: Heredocs mis-escape on Windows; write the file with the Write tool, then run it.   # at most 240 characters
category: action                    # action | topic | behaviour | preference | reference
status: active                      # active | superseded (with superseded_by) | retired
severity: medium                    # high | medium | low; high comes first
triggers:
  tools: ["^(Bash|PowerShell)$"]    # patterns over the tool's name
  input: ["<<\\s*'?EOF"]            # and over what it gets; only together with tools
  prompt: ["heredoc"]               # words in your message
  cwd: ["**/web-app*"]              # only in these folders
always: false                       # true: at every session start; keep these few
guard: ask                          # optional: ask | deny, for each matching call
created: 2026-09-18
last_verified: 2026-10-23
sources:
  - missions/<mission>/sessions/<session>/summary.md
portable: true                      # holds nothing personal; may go to another workspace
---
```

Only the title, the summary and the path are shown to the agent (a guard: the id and the summary). It opens the file when it needs the rest.

**Good lessons** have one problem, a narrow trigger, and a summary that works alone: the symptom and the fix. Press **Mark verified** when one still holds.
Set `superseded` (with `superseded_by`) or `retired` when it doesn't; don't delete it.

### How triggers match

| Trigger | The lesson is shown |
| --- | --- |
| `always` | At session start, as many as fit in 2500 characters, and again after the context was compacted |
| `prompt` | When a whole word or phrase is in your message; the 5 best matches, in 1500 characters. The same words don't bring the others later |
| `tools`, `input` | Before the matching call (800 characters). The agent reads it after that call, so it prevents the next mistake, not the first |
| `guard` | Every time: `ask` lets you decide, `deny` stops the call |

A lesson is shown once per session; a subagent gets its own copy. Claude Code checks calls of `Bash`, `PowerShell`, `Grep`, `WebFetch` and MCP tools, and
for guards also `Edit`, `Write` and `MultiEdit`. A trigger on another tool, such as `Read`, never fires.

### Source citations

`sources:` names where it came from: a path under `content/`, a wiki-link, an address, or free text. A path can carry `lines`, `digest` and `note`; with a `digest` the
lesson's page says when the source has changed. `lessons.mjs cite <path under content/> [--lines a-b]` writes such an entry.

## The hooks

They are in the plugin, `plugins/dodd/hooks/hooks.json`. A hook never breaks a session: on any error it says nothing.

| When | What happens |
| --- | --- |
| Session start | The `always` lessons, the session's id for its log (once there is a lesson), what waits for your approval, and that the dashboard is off when it is |
| Your message | Matching lessons; the [model advisor](#the-model-advisor) |
| Before a tool call | Matching lessons, guards, the [approval guard](#the-guard) and the [git guard](#the-git-guard) |
| End of a turn | In the workspace, after 20 tool calls without a log it offers to write one, and again after 40 more, at most three times; the Worktrees pack's checks |
| Around a compaction | The [checkpoint](#the-pre-compaction-checkpoint) |

Codex cannot ask, so there a guard that asks stops the call ([codex.md](codex.md)). Each checked tool call costs one start of Node, about 0.3 s on Windows.

| Variable | Effect |
| --- | --- |
| `DODD_LESSONS=0` | No lessons, no reminder at the end, no facts, no checkpoint, no presence, no notices, no word that the dashboard is off |
| `DODD_LESSONS_TOOL=0` | No lessons before tool calls, also none of your own guards among them; no presence or notices there |
| `DODD_LESSONS_STOP=0` | No reminder at the end, no facts, no checkpoint |
| `DODD_LESSONS_SELFCHECK=1` | The agent checks its claims once at the end |
| `DODD_GIT_GUARD=0`, `DODD_OUTWARD_GUARD=0` | No git guard; no scan of public text |
| `DODD_PROTECTED_PATHS`, `DODD_PROTECTED_BRANCHES` | More folders; more branches as `owner/name:branch`. Separate with `;` |
| `DODD_OUTWARD_REPOS` | More repositories whose public text is scanned |
| `DODD_CHECKPOINT=0`, `DODD_MODEL_ADVICE=0` | No checkpoint and no facts; no model advice |

Set them in the `env` of Claude Code's settings. The command line of an agent cannot switch a guard off.

### Where the hooks run

Claude Code keeps a copy of the plugin. That copy starts the code of the core named in the same profile's marketplace list, so a core update changes the
rules at once. New hooks and skills need `claude plugin update dodd@dodd`, or only a new session when the marketplace `dodd` is that core's own folder:
Claude Code reads the plugin there.

They run in the workspace, and in every other project after an [attach](attach.md), or with this in `~/.claude/settings.json`:

```json
{
  "env": { "DODD_HOME": "<workspace folder>" },
  "extraKnownMarketplaces": { "dodd": { "source": { "source": "directory", "path": "<core folder>" } } },
  "enabledPlugins": { "dodd@dodd": true }
}
```

### The git guard

It keeps agents from changing checkouts that nobody should edit: the installed core and packs, the `protected` folders of your
[project profiles](worktrees.md), and `DODD_PROTECTED_PATHS`.

- **Stopped there:** `commit`, `push`, `pull`, `checkout`, `merge`, `rebase`, `reset`, `stash`, `clean`, `add`, `rm`, `mv`, `update-ref`,
  `checkout-index` and `submodule update`, among others. Reading, `add`, `rm` and `mv` with `--dry-run`, and `fetch` are free.
- **A base clone** may also go to `main` and `pull --ff-only`.
- **Finished branches** in a base clone can be deleted when `origin`'s default branch contains them. The deletion stands alone in its call, with the full
  folder and plain names: `git -C <folder> branch -d <branch>`.
- **Protected branches:** a push to a repository's protected `main`, or of a release tag of Dodd-Zone/dodd, is stopped from any folder.
- **Public text:** `gh` calls that post to Dodd-Zone/dodd or a repository in `DODD_OUTWARD_REPOS` are scanned first for keys (Anthropic, AWS, GitHub, GitLab,
  Google, npm, OpenAI, Slack, Stripe, Telegram, JWTs, private keys), addresses and personal paths.
- **It reads Git** also behind `timeout`, `xargs`, `cmd /c` and `bash -lc`. A wildcard behind `cd` stands for the
  folder it matches. A spelling that can be read in two ways, such as `cd /d x`, is judged both ways.
- **It does not see** Git inside a script or behind a Git alias. A command it cannot read passes. It protects against mistakes, not against intent.

### The guard

It keeps the decisions that are yours in your hands. An agent cannot approve a lesson or a skill, decide a knowledge update that waits for you, give a pack
more rights, or change the state that records this, the installed Dodd, or the settings that switch Dodd's hooks on: those you change by hand. Reading is
free.

A stopped call says what is protected, which words stopped it and the right way. These stand alone in a call and ask you:

| Command | What it does |
| --- | --- |
| `dodd packs lock --write --expected-plan <planId> …` | Writes the pack lock |
| `dodd packs trust <owner>/<repo> --write --expected-plan <planId> …` | Trusts a pack source |
| `dodd pack-grant … --yes --confirm <token>` | Changes what a pack may do |
| `node <core>/ops/scripts/state-backup.mjs restore <backup> --ws <workspace>` | Restores a backup with its approvals |
| `gh pr merge <number> --repo <owner>/<name> --merge` | Merges during a [release hold](tasks-and-mcp.md#notices) |

In Claude Code an agent also changes `.dodd/machine.yaml`, with Edit or Write and the file's full path:

- **Free:** the folders of a project.
- **It asks you, and names every change:** everything else, such as the switch of a pack, and a folder change that ends the protection of a checkout.
- **Blocked:** a change that Dodd can't read for certain, one by a command, and all of it in a workspace below a folder that begins with a dot.

In Codex and Antigravity the question would not reach you, so the file stays blocked there: do that step in a Claude thread.

- **It stopped something harmless?** Put text that only mentions a protected name into a file (`git commit -F`, `--body-file`), and edit sources with the
  editor.
- **A very long command** (over 4000 characters, with five or more changes of the folder, or with very many names) is checked for 5.5 seconds at most. Without an answer by then it is stopped: save its text in a file
  first. (`DODD_GUARD_CLOCK_MS` makes this shorter, for the self-tests.)
- **To test on a copy,** use a workspace under the temporary folder or a worktree, with plain full paths.
- **The whole `.dodd` folder** may not be deleted, moved or overwritten, also not from above it or with `git clean -fdx`.
- It is a barrier against mistakes, not a sandbox. An alias, or a path put together at run time, gets past it, and a program that runs as you can do what you can. If the approval record is lost, no lesson is shown.

### The model advisor

It compares the task in your message with the session's model and effort and with your usage limits, by local rules, without any request. When
something fits clearly better it asks once: continue, switch first, or go to another tool. It never switches by itself. Small requests are left alone. At most two
suggestions per session; "keep this model" ends them. A child's report that comes back, and a task another T3 Code thread hands over, bring no question.
The models are in `packages/core-lib/src/models.json`; override them with `advisor.models` in
`dodd.config.yaml`.

### Session facts

At the end of a turn the hooks write down what the session did, without a model: tools, skills, errors by the last line that looks like one ([more](configuration.md#answers-that-are-no-failure)), retries, compactions, lessons shown.
One line at a time in `.dodd/sessions/<session>/facts.jsonl`, with keys and paths removed. A failure that repeats in three sessions becomes a lesson candidate.

### The pre-compaction checkpoint

Before Claude Code compacts a long session, the hook asks it to keep decisions, files, branches, open items and your last instruction. Afterwards it saves the
summary in `.dodd/sessions/<session>/checkpoint.md`, without keys and addresses, and the session gets a line that names it. The session log uses it later.
Its `task` is the one the session works on by its presence, else the task that lists the session (of several the one with the highest number). Without either it is a task number from the tool calls, and only when they name just one task that exists; it then stays until something links the session. A task that was linked before stays too, also when the link is gone.

## Session logs

`dodd:session-summary` writes `summary.md` with `schema: 3`. Its one YAML block can hold:

- `friction-signals`: at most five, each with `type` and `what`; optional `severity`, `root-cause`, `improvement`, `recurrence-of: <lesson id>`, `lesson-candidate`.
  Types: `tooling-limit`, `wrong-direction`, `iteration-on-content`, `convention-mismatch`, `workaround`, `retry`, `assumption-fail`, `scope-creep`,
  `missed-agent-dispatch`, `user-correction`, `missing-context`.
- `lesson-candidates`: `title`, `summary` (at most 240 characters), optional `category`, `severity`, `triggers` and `detail`.
- `improvement-candidates`: ideas for Dodd ([shipping.md](shipping.md#ideas-from-sessions)).

A full log on request is `interaction-log.md` with `schema: 2`; each signal then also needs `severity`, `root-cause` and `improvement`. Check one with
`lessons.mjs logs --file <log>`.

## The queue

`lessons-intake` (daily, free) reads new logs and reports, new feedback and reference notes in Claude's memory folder, and repeated failures from the session
facts. It never writes a lesson. In [Review](dashboard/review.md) you:

| Action | Effect |
| --- | --- |
| **Accept** | Writes the lesson, with your edits, and approves it. Before the first [**Approve current set**](#approving-lesson-changes) on a computer it only writes it |
| **Merge into** | Adds it as a source to an existing lesson |
| **Reject** | It is not offered again |
| **Accept** or **Merge** on a held back one | Admits it over the weekly limit, then does that. It has no **Reject** |

- **At most 5 new ones per 7 days.** The others wait under **Held back**: reopened and revised ones come first, then the ones seen in most sessions. What stays
  undecided for long expires, and comes back only with new evidence. A waiting one without an expiry date, for
  example from a hand-edited queue, never expires; Review and `lessons.mjs queue` say so. `modules.dodd-improve.config.maxNewPerWeek` changes the number.
- **Ideas for Dodd have the same limit,** with a number of their own: `maxNewProposalsPerWeek`, also 5 ([shipping.md](shipping.md#ideas-from-sessions)). Review has no list of the held back ones.
- **The same title and category from another session** adds evidence instead of a second item. After a rejection it stays rejected; after an acceptance it counts as a
  recurrence.
- **Two with one title in the same log** are two items. When the log is edited, the changed text replaces an item with its title, as a rule the one it is most like; an edited version of a rejected one is offered again.
- **A memory** that you accept leaves `MEMORY.md`, which every session loads; a pointer stays in its file.
- `dodd:improve` can leave a suggestion with a better draft. It decides nothing.

### A decision applies to what was shown

The page sends back a digest of the item as you saw it (`expected`). If the item changed since, nothing is written and the page says so.

### The owner's notes

You can add a reason to a rejection, or **Ask for changes**, at most 800 characters. Agents read a request with `lessons.mjs queue`; it doesn't show a reason,
which stands in Review's History. Both stay on this computer.

## Approving lesson changes

A lesson changes what every session is told. So a new or changed one waits for your click in Review; until then sessions get the last approved version. The
approval is per computer, in `.dodd/lessons/activations.json`.

**What needs approval:** `title`, `summary`, `category`, `status`, `superseded_by`, `severity`, `always`, `guard` and `triggers`. The text below them doesn't.

| Change | Until you approve |
| --- | --- |
| A new lesson | Not shown |
| Changed fields | The approved ones are shown |
| A file with a mistake | The approved version is shown; `lessons.mjs validate` names the mistake |
| Deleted | It stays active |

- **There is no command to approve.** `lessons.mjs approve` only opens Review.
- **First time on a computer,** or when the record is lost or damaged: no lesson is shown, guards included, until you press **Approve current set**. In a Git
  workspace with a commit that approves the committed versions, and a lesson that isn't committed then needs its own **Approve** in Review. Without a commit it approves the files as they are.
- A lesson file over 64 KB cannot be approved.

## Escalation

A lesson that is shown and still doesn't help moves up: prompt words, a tool trigger, always, a guard. The Lessons page (**Recurring**) proposes the next step.
**Give it to every session** and **Ask before matching tool calls** apply with one click; new triggers you write yourself.

## The monthly maintenance review

The job `maintenance-review` (1st of the month, free, only reads) lists what is broken or stale: triggers that never fire, near-duplicates, ideas whose task is done,
sources that are gone, old backups. The report is in `content/ops-runs/maintenance-review/`. `dodd:maintain` goes through it with you and changes only what you agree
to. `modules.dodd-improve.config.reviewDays` (60) is how far it looks back, `staleMarkers` your own words for "outdated". Broken lessons and logs also stand on
Knowledge > Health at any time.

## The CLI

`node ops/scripts/lessons.mjs <command> --ws <workspace>`:

| Command | Does |
| --- | --- |
| `validate`, `list`, `pending`, `health`, `review` | Reads and reports |
| `match --prompt "…"`, `match --tool Bash --input "…"` | Shows which lessons would come |
| `stats --days 14` | How often each was shown, and which never |
| `verify <id>` | Sets `last_verified` to today |
| `intake`, `queue [--all\|--held]` | Runs the intake; lists candidates |
| `accept <cid>`, `merge <cid> <id>`, `reject <cid>`, `admit <cid>` | Decides. A lesson accepted here still waits for approval |
| `suggest <cid> --action <a> --note "…"` | Leaves a suggestion |
| `escalations`, `escalate <id> <4\|5>` | Proposes or applies the next step |
| `migrate memory <file>` | Makes a candidate of a memory note |
| `export --portable --out <dir>` | Copies the lessons marked `portable`, without their sources. Read them before you share them |

## Machine state

In `.dodd/lessons/`. `index.json` and `sessions/` can be deleted. `fired.jsonl` is the record of what was shown. Keep `queue.json` (your decisions) and
`activations.json` (your approvals).

`queue.json.lock` is there while a list is written. The next writer takes away the lock of a process that was killed on this system. If the error "Queue is locked"
stays, make sure that no Dodd process writes, then delete the lock and a `queue.json.lock.takeover.lock` beside it.
