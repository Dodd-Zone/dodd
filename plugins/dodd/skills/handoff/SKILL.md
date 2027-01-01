---
name: handoff
description: |
  Write a forward-looking briefing (context, decisions, state, key files, next steps) into the session's folder so the next session can resume exactly here. Use when the user says "handoff", "hand off", "continue later", "pick this up later", "save context for next session", or a session ends with unfinished work. Not for a retrospective log: that is dodd:session-summary.
metadata:
  version: "1.0.0"
  domain: dodd
  tags: [handoff, context-transfer, continuation, dodd, session]
---

# Dodd Session Handoff

## Purpose

When a session ends with work still in progress, create a handoff document that acts as a briefing packet for the next session. The goal is zero ramp-up time — the next session reads this document and can immediately continue as if no interruption happened.

This is different from `dodd:session-summary`:
- **session-summary** = flight recorder (what happened, for the archive)
- **handoff** = mission briefing (what the next pilot needs to know, for continuation)

A handoff document is context-dense and action-oriented. It should contain everything the next session needs to load into its context window and start working — not a narrative of what happened, but a snapshot of where things stand and where they're going.

## When to Use

- Session ending with unfinished work
- Context window getting full and you need to start fresh
- Switching focus and wanting to resume this thread later
- Complex multi-session task that needs continuity across conversations
- Before closing out for the day on an ongoing project

## When NOT to Use

- Session is fully complete with no remaining work — use `dodd:session-summary` instead
- Just want a record of what happened — use `dodd:session-summary`

## Steps

### 1. Identify or Create Session Folder

Sessions live **under their parent mission**. Work on Dodd itself is a mission like any other. Decide the parent (the same rule as `dodd:session-summary`):

1. If the work belongs to a specific mission, use `content/missions/<mission>/sessions/`.
2. If unsure which mission, ask the user: *"Which mission does this belong to? (or 'none')"*.
3. With no mission, use the general mission, `content/missions/general/sessions/`. If the work warrants a new mission, propose it rather than creating it.

Then check if a session folder already exists under that parent for today's work:
- If yes, add the handoff document there.
- If no, create one: `<parent>/sessions/YYYY-MM-DD-<short-slug>/`.

The handoff lives alongside the session summary (if one exists) — they serve different purposes but complement each other. If a `summary.md` already exists in the folder, the handoff should reference it.

### 2. Capture Current State

Scan the conversation and gather:

**Mission status** — What were we trying to accomplish? How far did we get? Express this as a clear percentage or milestone marker, not vague language.

**Key decisions already made** — Decisions the next session should NOT revisit. Include the rationale so it doesn't re-debate settled questions.

**What worked** — Approaches, tools, patterns that succeeded. The next session should reuse these.

**What didn't work** — Failed approaches, dead ends, things to avoid. Saves the next session from repeating mistakes.

**Critical context** — Information discovered during the session that isn't obvious from the code alone. Domain knowledge, API quirks, gotchas, edge cases, stakeholder preferences.

**Active files** — The specific files that were being worked on, with their paths and a one-line description of their current state. This is the most important section for fast context loading — the next session should read these files first.

**Research & findings** — Any research results, data gathered, links found, or analysis performed that the next session needs.

### 3. Write the Handoff Document

Write it with the Dodd MCP tool `session_log_write` (`kind: "handoff"`) when it is available: it puts the file in the folder that already records this session, else in the session's home (its task's mission, its parent session's, or `content/missions/general/sessions/`), from any working folder. When the tool is missing or doesn't answer, save the text to a file outside `content/` and run `dodd log write --kind handoff --file <file> [--task <id or key>] --ws <workspace>` (without `dodd` on the PATH: `node <core>/ops/scripts/dodd.mjs log write …`): the same rules, without the dashboard; a refusal says what to do. Only when that can't run either, save to `<parent>/sessions/YYYY-MM-DD-<slug>/handoff.md` (where `<parent>` is the mission folder, e.g. `content/missions/2026-04-03-email-sending-fix`, or `content/missions/general`):

```markdown
---
aliases:
  - YYYY-MM-DD-<slug>-handoff
type: session
session_id: <this Claude session's id>   # from CLAUDE_CODE_SESSION_ID; see below
harness: claude-code | codex | antigravity   # the program this session runs in
date: YYYY-MM-DD
status: partial | blocked
next:                   # the brief shows it to the next session
  date: YYYY-MM-DD
  action: <the first thing to do, one line of at most 280 characters, paths from the workspace>
tags:
  - <flat tags: service or project keys, topics (kafka, email, ci, auth, dodd, skills), tools (github, slack, grafana, snowflake)>
---

# Handoff: <What we're working on>

**Date:** YYYY-MM-DD
**Status:** <in-progress | blocked | paused>
**Priority:** <P0 | P1 | P2>
**Next session should start by:** <one concrete sentence — the first thing to do>
**When that is done:** set `status: complete` at the top of this file, so the brief stops offering it

## Mission

<2-3 sentences: what we're trying to accomplish and why>

## Current State

<Where exactly are we? Be specific — "Step 3 of 5", "MVP works but missing error handling", "Research complete, implementation not started", etc.>

## Acceptance Evidence (optional)

- Action and target: <the user-visible change and account, repository or install>
- Observed result and source: <readback, delivery result, exact source ref or artifact; date and runtime/build when relevant>
- Pending verification: <remaining check, who can perform it and what proves success; or none>

## Key Decisions (settled — do not revisit)

| Decision | Rationale |
|----------|-----------|
| <what was decided> | <why — so the next session understands and doesn't re-debate> |

## What Worked

- <approach/tool/pattern that succeeded — reuse this>

## What Didn't Work

- <failed approach> — *why it failed, so next session doesn't retry*

## Active Files

Read these files first to rebuild context:

| File | State | Notes |
|------|-------|-------|
| `path/to/file` | <created / modified / needs-work> | <what's in it, what's left to do> |

## Critical Context

<Information not obvious from the files — domain knowledge, API behavior, stakeholder requirements, environment quirks, gotchas discovered>

## Research & Findings

<Any research results, data, links, or analysis the next session needs. Include enough detail that the next session doesn't need to redo the research.>

## Remaining Work

Ordered by priority — this is the next session's task list:

1. [ ] <most important next step — start here>
2. [ ] <second priority>
3. [ ] <third priority>

## Related

- <Wiki-links to related missions, e.g.: Mission: [[mission-slug|Mission Title]]>

## Prompt for Next Session

> <A ready-to-paste prompt that the user can give to the next session to get it up to speed. Should reference this handoff document and include the immediate next action.>
```

**Frontmatter rules:**
- `aliases` must use the pattern `YYYY-MM-DD-<slug>-handoff` to avoid collision with summary.md in the same session folder
- `next.action` is the first item of Remaining Work. Put text with a `:` or `#` in double quotes
- `tags` should be flat (no nesting). Use service names, topics, and tool names relevant to the work.
- Add wiki-links in the Related section to any missions this handoff relates to

`session_id` is this session's id: in Claude Code run `echo $CLAUDE_CODE_SESSION_ID` (bash) or `$env:CLAUDE_CODE_SESSION_ID` (PowerShell); in Codex it is `CODEX_THREAD_ID`, in Antigravity the Conversation ID. Recording it is how the Dodd dashboard knows the session is accounted for, so it stops listing it as untracked, and it lets the user resume it (`claude --resume <id>`). If the variable is empty, leave the line out rather than guessing.

### 4. Sections Are Flexible

Not every handoff needs every section. Skip what's empty. But these are non-negotiable:
- **Mission** — what we're doing
- **Current State** — where we are
- **Active Files** — what to read first
- **Remaining Work** — what to do next
- **Prompt for Next Session** — ready-to-paste startup prompt

Include **Acceptance Evidence** when external state, a manual change or exact
provenance determines completion. Use the task's evidence record and link it
when one exists. Keep an unobserved result pending; distinguish implemented,
tested, released and installed. For PR work, retain the exact head, required
checks, review and merge result from that same record. Never include secrets.

The "Prompt for Next Session" is the most important output. It should be a self-contained instruction that the user can paste into a fresh Claude session. It should reference the handoff file path, mention the `summary.md` if one exists in the same folder, and summarize the immediate task. Example:

> "Read the handoff at `dodd/content/missions/fleet-client-auth-refactor/sessions/2026-03-26-fleet-client-auth-refactor/handoff.md` and continue the auth middleware refactor. We're on step 3 — the token validation is done but the session management still needs migration. Start by reading `src/middleware/auth.ts` and the design notes in the handoff."

### 5. Present to User

Show the handoff in conversation AND confirm where it was saved. Highlight the "Prompt for Next Session" so it's easy to copy.

> Handoff saved to `<parent>/sessions/YYYY-MM-DD-<slug>/handoff.md`
>
> **To resume, paste this into your next session:**
> <the prompt>

## Output

| Output | Location |
|--------|----------|
| Handoff document | `<parent>/sessions/YYYY-MM-DD-<slug>/handoff.md` (where `<parent>` is `content/missions/<slug>`, or `content/missions/general`) |
| Conversation output | Handoff shown inline with copyable resume prompt |

## Acceptance Criteria

- [ ] Handoff saved to correct session folder under the mission (or the general mission)
- [ ] Mission and current state are clear enough that someone with no context understands where things stand
- [ ] Active files are listed with paths and current state
- [ ] Key decisions include rationale (prevents re-debating)
- [ ] Dead ends are documented (prevents re-attempting)
- [ ] Remaining work is ordered by priority
- [ ] "Prompt for Next Session" is self-contained and actionable — could be pasted cold into a new session
- [ ] Critical context captures non-obvious information that would be lost between sessions
