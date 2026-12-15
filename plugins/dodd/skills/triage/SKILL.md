---
name: triage
description: |
  Turn the inbox's brain-dump notes into proposed tasks, create them once the user confirms, and archive each note with what it became. Use when the user says "triage", "triage my inbox", "triage the brain dump", "process my notes", "turn my notes into tasks", or "what's in my inbox". Not for Jira tickets, or for running the tasks it creates.
metadata:
  version: "1.0.0"
  domain: dodd
  tags: [dodd, tasks, inbox, brain-dump, triage]
---

# Dodd Triage

## Purpose

The brain dump (`content/inbox/` in the Dodd workspace) is where the user throws anything they must not forget, unstructured, from the dashboard's capture bar or from a session. Triage turns those notes into tasks the user can plan with, and empties the inbox. The user decides; you propose.

## Tools this skill needs

The Dodd MCP server's tools. Find them by what they do, whatever prefix this client gives them (for example `mcp__dodd__inbox_list`, or another server name the user chose):

| Tool | Used for |
|---|---|
| `inbox_list` | The notes waiting for triage, with their full text |
| `project_list` | Projects a task can be filed under (with their keys), labels in use, and the statuses and priorities |
| `task_list` | Open tasks, to spot duplicates and give dates context (its result has `today`) |
| `inbox_triage` | Create a note's tasks and archive the note, in one call |
| `inbox_archive` | Archive a note that becomes no task |

**If these tools are not available, stop** and tell the user how to register the server (it is registered once, at user level, never inside a repository):

```
claude mcp add --scope user dodd -e DODD_HOME=<Dodd workspace folder> -- node <Dodd core checkout>/services/mcp/bin/dodd-mcp.mjs
```

The workspace folder is the one holding `content/` and `dodd.config.yaml`; the core checkout is the Dodd code repository. After adding it, the user starts a new session (or reconnects MCP servers) and runs triage again. Do not fall back to editing files in the workspace by hand: the server validates every task and keeps ids unique.

## Steps

### 1. Read

Call `inbox_list`, `project_list` and `task_list` (open tasks). If the inbox is empty, say so in one line and stop. When a note is something only the user can decide and it can wait, you may propose turning it into a question (`decision_ask`) instead of a task.

If the user narrowed the request ("only the last five", "just the notes about the offsite"), work on those notes only.

### 2. Propose

For each note decide one of:

- **Tasks** (one or more). A note often holds several actions; split them. Give each:
  - `title`: short and imperative ("Renew the staging certificate"), not the note's wording copied.
  - `project`: a project key from `project_list` (group `project`) when one fits; otherwise leave it out rather than inventing one. Say when you think a new project is warranted and let the user add it (Tasks, Settings).
  - `labels`: prefer labels already in use.
  - `owner`: `ai` only when an agent could do the whole thing from a written brief, with no judgment calls, access or conversations only the user has (drafting, research, code changes, summaries). Everything else is `me`. When unsure, `me`.
  - `due` / `scheduled`: only when the note says so. Turn relative dates into `YYYY-MM-DD` using `today` from `task_list`, and show the date you computed.
  - `priority`: only when the note makes it clear.
  - `body`: for an `ai` task a `## Brief` section the agent can follow on its own: the goal, the context it needs (links, paths, names from the note), what done looks like, and limits ("do not merge", "draft only"). For a multi-step `me` task, `- [ ]` checklist lines. Keep the note's own words available: quote the relevant part under `## From the note` when it adds context.
- **No task**, with a reason: a duplicate of an open task (name it), already done, or not actionable.
- **Keep**: too unclear to act on. Leave it in the inbox and ask the user one question about it.

Show the whole proposal at once, compact, numbered so the user can answer briefly:

```
1. "Offsite: book a room and send the agenda"  (captured 2026-10-20)
   1a. Book a room for the offsite      me  project offsite  due 2026-10-24
   1b. Draft the offsite agenda         ai  project offsite  brief: one page, three sessions...
2. "rotate the deploy key"  ->  no task: duplicate of T-0012
3. "the thing from the standup"  ->  keep: which thing, and what is the action?
```

Then ask: apply all, apply some ("1 and 2"), or change something ("1b owner me", "drop 1a"). **Write nothing before the user answers.**

### 3. Apply

For each confirmed note:

- with tasks: one `inbox_triage` call, `note_id` and the note's `tasks` (each with the fields above and `body`). It validates every task before writing any; if it returns an error, fix the named field (or ask the user) and call it again for that note.
- with no task: `inbox_archive` with the reason (for a duplicate, also `became` with the existing task id).
- kept notes: nothing.

### 4. Report

One short block: the tasks created (id, title, owner), the notes archived without a task, and the notes left in the inbox with the open question for each. Mention any `ai` task that is ready for an agent: the user can start one from the Tasks page ("Copy launch command") or by asking a session to "work on T-0042".

## Working on a task afterwards

If the user then asks this session to work on one of the tasks: call `task_link_session` with the task id and this session's id (from `CLAUDE_CODE_SESSION_ID`: `echo $CLAUDE_CODE_SESSION_ID` in bash, `$env:CLAUDE_CODE_SESSION_ID` in PowerShell), set the status to `doing` with `task_update`, and record progress with `task_update` `append` as you go. Set `done` only when the user agrees it is done.

## Rules

- The user confirms before anything is created or archived.
- Never edit task or inbox files directly; always through the tools.
- Do not start, schedule or delegate work. Dodd tracks work; it does not orchestrate it.
- Never put secrets, tokens or passwords from a note into a task. If a note contains one, tell the user and leave that note in the inbox.
- No emojis.
