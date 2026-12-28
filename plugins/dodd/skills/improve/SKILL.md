---
name: improve
description: |
  Review Dodd session logs and propose concrete improvements to the Dodd workspace itself. Scans every session folder (under `content/missions/`) for recurring friction, workflow gaps, and missed opportunities, then produces prioritized improvement proposals — new skills, agent-definition fixes, CLAUDE.md updates, templates, automation scripts, or workflow changes. Use this skill when the user says "improve Dodd", "review sessions", "what can we do better", "Dodd self-improve", or periodically after accumulating several session logs.
metadata:
  version: "2.0.0"
  domain: dodd
  tags: [improvement, self-improve, dodd, ops, learning-loop]
---

# Dodd Self-Improvement

## Purpose

Dodd gets better by learning from its own session logs. This skill reads sessions from every mission's session folders, `content/missions/<mission>/sessions/` (work on Dodd itself is a mission like any other). It identifies patterns in friction, dead ends, and improvement ideas, and proposes concrete changes to the workspace. It's the feedback loop that turns experience into capability.

Think of it as Dodd reviewing its own flight recorder and upgrading itself.

## When to Use

- After accumulating 3+ session logs — "review what we've learned"
- When something felt clunky — "that workflow was painful, let's fix it"
- Periodically (weekly recommended) — "Dodd, self-improve"
- When the user points to a specific session — "look at yesterday's session and improve from it"
- After completing a mission — retrospective on what worked and what didn't

## When NOT to Use

- For improving a specific code project's skills — use that project's own skill framework (an org pack's CLAUDE fragment names it)
- For creating a brand new skill from scratch — use `/skill-creator`
- For summarizing the current session — use `dodd:session-summary` first

## Inputs

| Input | Description | Default |
|-------|-------------|---------|
| `scope` | `all`, `recent` (last 7 days), or a specific session file path | `recent` |
| `focus` | Optional area to focus on: `skills`, `templates`, `workflow`, `claude-md`, `automation` | All areas |

## Steps

### 1. Gather Session Data

Session folders live under their mission: `content/missions/<mission>/sessions/YYYY-MM-DD-<slug>/` (sessions with no other mission are under `content/missions/general/`). Earlier improvement reviews are reports in `content/ops-runs/dodd-improve/` and `content/ops-runs/dodd-improve-weekly/`.

Folders whose name starts with `_` are templates; skip them.

Scan across all of them. Each session folder may contain:
- `summary.md` — human-readable session log (always present). A **lean log** says `schema: 3` in its frontmatter and carries one fenced YAML block with `friction-signals` (at most 5, each `type` + `what`, optional `recurrence-of` / `injected` / `lesson-candidate`) and optional `improvement-candidates`. This is the default log since T-0118.
- `learnings.md` — patterns observed + candidate skills + project implications (structured prose; only in a **full log**, written on request)
- `interaction-log.md` — structured YAML with `skills-used` + `agents-used` + `friction-signals` blocks (only in a full log; when present it is the folder's log and `summary.md` has no YAML block)
- `handoff.md` — forward-looking briefing if the session had incomplete tasks
- Other artifacts — research outputs, generated files

Read session folders based on scope:

- **`recent`** — folders from the last 7 days (by folder name date prefix)
- **`all`** — every session folder
- **specific path** — just that one folder or file

**For each session, prefer structured artifacts over prose:**

1. **The folder's log** (`node <core>/ops/scripts/lessons.mjs logs` lists them): `interaction-log.md` when present, else a `schema: 3` `summary.md`. Parse the YAML `friction-signals` block directly. A full log's entries carry `type` / `severity` / `root-cause` / `improvement`; a lean log's carry `type` and `what` (severity defaults to low), so cluster lean signals by `what` and `recurrence-of`, and expect no patterns section. This is the highest-signal input — use it first. Also parse `agents-used`: an `outcome` of `success-with-correction` or worse on the same `agent` across 2+ sessions is a direct signal that agent's definition needs an edit; a `missed-agent-dispatch` friction-signal means the agent's `description`/trigger phrasing needs sharpening, not the agent's body.
2. **`learnings.md`** — extract patterns observed, candidate skills proposed, tooling friction worth memorializing, project implications.
3. **`summary.md` prose** — fall back to prose extraction only for what the YAML does not cover (Changes, Decisions, Checked, Open; older logs: Tools Used, Outcomes, What Remains). Re-extract Friction & Dead Ends from prose only when the folder has no log at all (older sessions with a plain `summary.md`).
4. **`handoff.md`** — note its existence; repeated handoffs on the same mission topic signal stalled work.

**Then the session facts, for every session in scope, logged or not:** `node <core>/ops/scripts/lessons.mjs facts --days <scope in days>` (add `--json` to parse it). The hooks extract these from each transcript with no LLM (`.dodd/sessions/<id>/facts.jsonl`, local): skills and agents used, tool failures and denied calls with the number of sessions each recurred in, repeated calls, lessons fired and compactions. They replace what the full log's `skills-used` / `agents-used` used to give, and they cover sessions that wrote no log. A failure in 3+ sessions is already a pending lesson candidate (the intake adds it); judge it here as a lesson or a tool fix like any other cluster. Never read raw transcripts instead: they are large and deleted after about 30 days.

For older sessions that pre-date the three-artifact convention (have `summary.md` only), fall back to extracting Friction & Dead Ends + Dodd Improvements + Tools Used from prose. Also capture across all sessions:

- Projects touched (cross-project patterns)
- What Remains / Remaining Work items (workflow gaps)
- Handoff patterns (repeated handoffs on the same mission signal stalled work)

### 2. Promote recurring signals into lessons

Reusable knowledge lives in **lessons** (`content/vault/lessons/<id>/README.md`, see `docs/lessons.md` in the core). The `dodd` plugin hooks inject them into sessions automatically. Promotion means a lesson, not a new row in a README or a memory file. The machinery does the mechanical part; this step does the judgment it can't.

**Read the loop's state first** (`<core>` is the core checkout: the `DODD_CORE` environment variable, else `dodd-core` beside the workspace folder):

- `node <core>/ops/scripts/lessons.mjs intake`, then `node <core>/ops/scripts/lessons.mjs queue`: candidates already queued from session logs, reports and new memories.
- `node <core>/ops/scripts/lessons.mjs escalations`: lessons whose problem came back, and the proposed next rung.
- `node <core>/ops/scripts/lessons.mjs stats --days 30`: what fired, and what never fired.
- `node <core>/ops/scripts/lessons.mjs health`: stale lessons, dead sources, stale open known issues, always-loaded size.

**Then, for each friction-signal cluster** (the same root cause in 2 or more of the scanned sessions, judged by meaning, not exact words):

| Situation | Proposal |
|---|---|
| An existing lesson covers it, and it recurred after being injected (`recurrence-of` with the lesson in that session's fire log) | Escalate: `lessons.mjs escalate <id> 4` (always on) or `5` (guard), or rewrite its summary so it bites |
| An existing lesson covers it, and it never fired in those sessions | Fix its triggers: add prompt keywords or a tool and input regex that would have matched |
| No lesson covers it, and it is tied to a tool or command (tooling-limit, workaround, retry) | A new lesson with a tool trigger |
| No lesson covers it, and it is a topic (a service, a symptom) | A new lesson with prompt keywords |
| A behaviour pattern (wrong-direction, assumption-fail, user-correction) | A lesson only if it has a concrete trigger. Otherwise a proposal in step 4; always-on rules for behaviour have recurred anyway |
| `convention-mismatch` (a skill default conflicts with Dodd conventions) | A skill or `CLAUDE.md` edit (step 4) |

**How a new lesson gets in:** queue it, don't write it.
- Add the candidate to the report's YAML `lesson-candidates:` block (`title`, `summary` of at most 240 characters, `category`, `severity`, `triggers`, `detail`).
- Or queue it directly with `lessons.mjs migrate ki <KI-NNN>`, `migrate gotcha "<heading>"` or `migrate memory <file>` when it already exists in an old store.
- The user accepts it in the dashboard's Review, or with `lessons.mjs accept <cid>` after their yes.
- Don't duplicate: search `content/vault/lessons/` first, and propose a merge (`lessons.mjs merge <cid> <id>`) when a lesson already covers it.

**Promotion rules:**

- 2+ occurrences with a consistent root cause: propose (low risk).
- 1 occurrence with high severity: propose, flagged "single signal", so the user decides.
- Memory files: `feedback_*` / `reference_*` memories are migrated into lessons as they are touched (`migrate memory`); accepting one turns the memory into a pointer and removes its line from `MEMORY.md`.

List every proposal in the report's "Proposed promotions" section. The user approves each one in step 7.

**A reminder or a fix?** Before proposing a lesson, ask whether the friction is a bug or a gap in a tool, script, hook or config that could be fixed instead: a file that should not have a BOM, a helper every session rewrites, a command whose default is wrong, a check a hook could make. Then the proposal is the fix (an improvement-candidate with the repo, file and change), and a lesson only bridges the time until it ships. Say which in the suggestion (`tool-fix`).

### 2b. Leave a suggestion on the queue items this review touched

This step covers the items this period's sessions added or changed. **The full pass** (both queues whole, every lesson's validity, the rules and memories, project knowledge and its shared sources, stale content, cleanup) **is `dodd:maintain`**, run monthly from the `maintenance-review` job's report. Point the user to it when the queues are large or the report lists many findings.

- Read the new items: `node <core>/ops/scripts/lessons.mjs queue` and `node <core>/ops/scripts/proposals.mjs list`.
- An item with "the user asks for changes" waits for you first: do what the note says. For a candidate, edit its source, and the next intake shows the new version; for an idea, or when the source can't be edited, suggest the improved draft or write a new candidate, and say so in your suggestion. Answer a note once: it stays on the item, so skip an item whose suggestion does already what the note says.
- Cluster them with each other and with what is already queued or already a lesson.
- Check whether a proposal is already built (the CHANGELOGs, the code) before suggesting done; cite where.

Record a suggestion on each, so the user sees your recommendation next to it in Review. Accept in Review writes the original wording; the suggested one is written by `lessons.mjs accept <cid> --use-suggestion` after the user's yes. Write them as a JSON list and send them in one call each:

```bash
node <core>/ops/scripts/lessons.mjs suggest --file <scratch>/lesson-suggestions.json --by "dodd:improve YYYY-MM-DD"
node <core>/ops/scripts/proposals.mjs suggest --file <scratch>/proposal-suggestions.json --by "dodd:improve YYYY-MM-DD"
```

- **Lesson candidates:** `{ cid, action: accept | merge | reject | tool-fix | keep, target?, note, draft? }`. For `accept`, put the improved draft in `draft` (title, summary of at most 240 characters, id, category, severity, `triggers` with `prompt`, `tools`, `input`, plus `detail` and `guard`). For a cluster, suggest `accept` on the clearest one and `merge` with `target: <its draft id>` on the others.
- **Proposals:** `{ cid, action: done | merge | issue | task | lesson | reject | keep, target?, note }`. `done` needs the evidence in the note; `merge` names the leader's cid; `keep` says what decides it.
- A suggestion decides nothing, and only the user's yes turns one into a decision. Keep the notes short and concrete: they are what the user reads to decide.

**Project knowledge.** If this review changes a lesson or a rule, a project's knowledge or a shared source (`project-context.yaml`) may now say the opposite.

- Search the touched projects (`knowledge_search`) for the changed fact.
- Draft each correction as a knowledge update (`knowledge_propose_update`, one changed block each): with `apply: true` where a check proves the old text wrong, without it where the user should decide (it then waits in Review, as files with rules always do).
- Leave the wider knowledge audit to `dodd:maintain`.

### 3. Identify Patterns

Look across sessions for recurring themes. Group findings into categories:

| Category | Signal | Example |
|----------|--------|---------|
| **Repeated friction** | Same pain point in 2+ sessions | "Had to manually load CLAUDE.md for sibling project every time" |
| **Missing capabilities** | User worked around a gap | "Wanted to search Jira but had to do it manually" |
| **Template gaps** | User created ad-hoc structure that should be a template | "Kept writing the same research format" |
| **Workflow bottlenecks** | Steps that are slow, manual, or error-prone | "Always forget to update mission status" |
| **Underused tools** | Available integrations that never appear in sessions | "Has Figma MCP but never used it" |
| **Skill gaps** | Tasks that would benefit from a dedicated skill | "Frequently does competitive analysis without a structured approach" |
| **Agent gaps** | An existing agent (its file under a plugin's `agents/`, e.g. `plugins/dodd/agents/`) gave stale/wrong guidance, was missing a scenario, had the wrong tool scope, or its scope overlapped/conflicted with another agent | "an agent pointed at a clone that no longer exists"; "two agents both claimed the same CI-config task" |
| **Missed dispatch** | A task fell inside an existing agent's stated scope but the agent was never invoked (from `missed-agent-dispatch` signals) | "Fixed an e2e test by hand across 3 sessions without ever dispatching the e2e agent whose scope it was" |
| **CLAUDE.md gaps** | Instructions that are missing or unclear | "Cross-project inheritance didn't trigger correctly" |

### 4. Generate Proposals

For each finding, produce a concrete improvement proposal:

```markdown
### Proposal: <Short title>

**Type:** skill | agent | template | claude-md | automation | workflow
**Layer:** core | pack | workspace | lesson (core `docs/shipping.md`, "Where a change goes": org names, people, internal hosts and org credentials are pack; values and this install's content are workspace; knowledge is a lesson; machinery any install could use is core)
**Effort:** low | medium | high
**Impact:** low | medium | high
**Priority:** P0 | P1 | P2 (derived from impact/effort ratio)

**Problem:** <What's wrong or missing, with evidence from session logs>

**Proposal:** <Exactly what to do — be specific enough to implement>

**Evidence:** <Which session files show this pattern>
```

### 5. Prioritize

Sort proposals by priority (impact/effort ratio):
- **P0** — High impact, low effort. Do these now.
- **P1** — High impact, medium effort. Schedule these.
- **P2** — Nice to have. Backlog.

### 6. Write the Improvement Report

Save to `content/ops-runs/dodd-improve/YYYY-MM/YYYY-MM-DD-dodd-improve.md`, like other job reports. The lessons and proposals intakes read its YAML blocks from there. If the review logs itself with `dodd:session-summary`, that log goes to its mission as usual:

```markdown
---
type: report
job: dodd-improve
date: YYYY-MM-DD
reviewed: false
period: YYYY-MM-DD to YYYY-MM-DD
sessions-read: <count>
tags:
  - dodd
  - review
---

# Dodd Improvement Review

**Date:** YYYY-MM-DD
**Sessions Analyzed:** <count> (date range)
**Proposals Generated:** <count>

## Executive Summary

<3-5 sentences: overall health of Dodd, biggest pain points, top recommendations>

## Proposals

### P0 — Do Now

<proposals sorted by priority>

### P1 — Schedule

<proposals>

### P2 — Backlog

<proposals>

## Proposed Promotions

Auto-promotion candidates from Step 2 — signals seen 2+ times that can move into a durable registry:

| Target file | Entry | Source signals | Confidence |
|---|---|---|---|
| `content/vault/learnings/mcp-integration-gotchas/README.md` (Kibana) | <one-line title> | <session1>, <session2> | high / medium / single |
| `content/vault/learnings/known-issues/README.md` (Code) | <KI-XXX title> | <session1>, <session2> | high / medium / single |

## Patterns Observed

<Cross-cutting themes that don't map to a single proposal>

## Sessions Reviewed

| File | Date | Key Friction | Key Ideas |
|------|------|-------------|-----------|
| `content/<session-folder>/` (e.g. `missions/<mission>/sessions/YYYY-MM-DD-slug/`) | date | brief | brief |

## Improvement candidates

\`\`\`yaml
improvement-candidates:          # one per proposal that is not a lesson
  - title: <the proposal's short title>
    summary: <problem and proposal, at most 600 characters>
    layer: core | pack | workspace | unsure
    evidence: [<session folders>]
    detail: |                    # at most 2000 characters: what the user reads to decide
      <The evidence with numbers, the concrete change and the file, effort and impact, how to check it.>
\`\`\`
```

Every proposal that is not a lesson also goes in the `improvement-candidates` block, with real triple-backtick fences in the report (the backslashes only keep this template intact). The `proposals-intake` job queues them for the dashboard's Review page, where an idea earlier sessions raised counts as a mention instead of a duplicate. Before proposing, read the queue (`node <core>/ops/scripts/proposals.mjs list`): an idea already there needs no new entry.

### 7. Apply Accepted Improvements

After presenting the report, ask the user which proposals to act on. A `core` one becomes an issue for Dodd, which the user can open from Review (who develops Dodd uses `dodd-maintainer:ship`); a `pack` or `workspace` one is changed there. For each accepted proposal:

| Type | Action |
|------|--------|
| **skill** | Create a new skill in the workspace's `.claude/skills/<name>/SKILL.md`, or in the org pack's `plugin/` for org-specific ones. A change to a skill of Dodd itself is a `core` proposal |
| **agent** | Edit the agent's file (the workspace's `.claude/agents/<name>.md`, or an org pack's `plugin/agents/`; a change to an agent of Dodd itself, such as `dodd:admin`, is a `core` proposal) — fix a stale reference, add a missing "When to invoke" scenario, correct the `tools` list, or tighten the `description` trigger phrasing to close a `missed-agent-dispatch` gap. Redraw a scope boundary against another agent if two agents' descriptions now overlap. Only propose a brand-new agent file (rather than editing an existing one) when the recurring work genuinely doesn't fit any existing scope. |
| **template** | Create or update template in the appropriate directory |
| **claude-md** | Edit `CLAUDE.md` with the proposed changes |
| **automation** | Add a job definition in `<module>/jobs/<job>/` (prompt.md + config.yaml) of a module of the user's own or of the org pack, never in the core — see CLAUDE.md "Scheduled Jobs" |
| **workflow** | Update relevant conventions, templates, or CLAUDE.md sections |
| **promotion** | Accept, merge or escalate through the lesson queue: `lessons.mjs accept <cid>` (with `--id`, `--summary` or `--prompt` edits, `--draft-file`, or `--use-suggestion`), `lessons.mjs merge <cid> <id>`, `lessons.mjs escalate <id> <4\|5>`, or the dashboard: Review to accept or merge, the open lesson on the Lessons page to make it stronger. Run `lessons.mjs validate` after. A code bug in a service still gets a `KI-NNN` row in `known-issues/README.md` as its record, *plus* a topic lesson if sessions need to know it. |
| **close** | A proposal the user agrees is built: `proposals.mjs done <cid> --ref <pr\|commit\|release> --note <how>`. Do the same for every queued idea this review's changes complete, so the queue shows only open work. |

### 8. Track What Was Learned

For each applied improvement, create or update an entry in `content/vault/learnings/`:

```markdown
# Learning: <Title>

**Date:** YYYY-MM-DD
**Source:** <session-file-paths from the session folders read in step 1>
**Applied to:** <what was changed>

## What We Learned

<The insight>

## What We Changed

<The concrete improvement made>
```

If a learning already exists in `content/vault/learnings/` on the same topic, update it rather than creating a duplicate.

### 9. Report Back

Present the results:
- How many proposals were generated
- Which were applied
- What files were changed
- Suggest when to run the next improvement cycle

## Output

| Output | Location |
|--------|----------|
| Improvement report | `content/ops-runs/dodd-improve/YYYY-MM/YYYY-MM-DD-dodd-improve.md` |
| Applied changes | Various (skills, agents and jobs of the workspace or an org pack, CLAUDE.md, content/vault/learnings/) |
| Conversation output | Summary of proposals and actions taken |

## Acceptance Criteria

- [ ] All session files in scope were read and analyzed
- [ ] Findings are backed by evidence from actual session logs (not invented)
- [ ] Proposals are concrete enough to implement without further research
- [ ] Priority ordering makes sense (high impact + low effort = P0)
- [ ] Every queued lesson candidate and proposal the review looked at carries a suggestion with a reason
- [ ] Where this review changed a lesson or rule, the touched projects' knowledge was checked and corrections are proposed as knowledge updates (the full knowledge audit is dodd:maintain)
- [ ] User was asked which proposals to apply before making changes
- [ ] Applied improvements are tracked in `content/vault/learnings/`
- [ ] Report saved in `content/ops-runs/dodd-improve/`

## The Virtuous Cycle

```
Sessions → dodd:improve → better skills/templates/workflows → better sessions → repeat
```

The goal is compounding improvement. Each cycle should make the next session smoother and the next improvement review shorter. If the same friction keeps appearing across multiple reviews, escalate it — it needs a deeper fix.
