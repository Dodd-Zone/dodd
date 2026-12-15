# Audit briefs for dodd:maintain

One brief per area, for a read-only subagent (or for this session when the scope is small). Fill in the placeholders before sending:

- `<workspace>`, `<core>`, `<scratch>`: absolute paths;
- `<since>`: the previous review's date;
- `<reference-facts>`: what changed since then, one line each;
- `<flagged>`: the report's findings for the area.

Every brief starts with the same block:

```text
READ-ONLY. Do not edit, create, move or delete any file except your one result file; no git or gh
writes; never run lessons.mjs or proposals.mjs accept, merge, reject, escalate, verify, suggest, done
or intake; never call knowledge_propose_update. Never print secret values:
report key names only. Read-only repo mirrors are never edited. Say what you checked for each claim,
and mark what you could not check as unverified instead of guessing.

Workspace: <workspace>. Core: <core>. The maintenance-review report: <report json>.
What changed since the last review (<since>): <reference-facts>.
Scope: <flagged> plus everything created or changed since <since> (or: the whole store).
```

## Lessons

```text
Read <core>/docs/lessons.md ("The lesson format", "How triggers match", "Escalation", "Writing good
lessons"). For each lesson in scope (content/vault/lessons/<id>/README.md):
1. Validity: check its concrete claims cheaply against the current code, config and files (paths,
   scripts, flags, accounts, versions exist and behave as it says). Name what you checked.
2. Use: fires and sessions (the report's lessons.use), recurrences before and after injection
   (.dodd/lessons/queue.json "recurrences"), never fired, fires in most sessions.
3. Relations: duplicates, overlaps that should be one lesson, contradictions with another lesson or
   with the known-issues or gotchas entry it cites, or with a CLAUDE.md rule.
4. Delivery: would a code or config fix remove the need for it (a script handling the case, a check
   in a hook, a helper)? Name the repo, file and change; keep the lesson until the fix ships.
5. Recommend one: keep | verify | rewrite (new title, summary at most 240 characters, triggers) |
   merge-into:<id> | supersede-by:<id> | retire | tool-fix. An escalation to always-on or a guard only
   with a reason: always-on text costs every session.
Write <scratch>/maintenance/lessons.json: { lessons: [{ id, valid, checked, action, target, rewrite,
toolFix, reason, confidence }], clusters: [{ name, members, relation, resolution }] }.
```

## Lesson candidates

```text
Read <core>/docs/lessons.md ("The queue", "Moving the old knowledge in"). Accept writes a new lesson;
merge <cid> <lesson-id> adds a candidate as a source of an existing lesson; reject is permanent. For
each pending candidate in scope (.dodd/lessons/queue.json): recommend accept (an improved draft: id,
title, summary of at most 240 characters with the symptom and the fix, category, severity, triggers
that fire at the moment it applies, tested on sample inputs, detail, guard if a call should ask) |
merge-into:<lesson id> (and what text the lesson gains) | cluster leader or member (several about one
thing: accept the clearest, merge the rest into the id it gets) | tool-fix (repo, file, change) |
reject (obsolete or wrong, with the evidence) | keep (the question that decides it). Check facts
cheaply (a file exists, a command behaves as claimed). Flag contradictions with existing lessons.
Write <scratch>/maintenance/candidates.json: { candidates: [{ cid, action, target, draft, toolFix,
reason, checked, confidence }], clusters: [...] }.
```

## Proposals

```text
Read <core>/docs/shipping.md ("Where a change goes", "Ideas from sessions"). For each proposal in
scope (.dodd/proposals/queue.json), including the ones sent to an issue or a task: recommend done
(built: cite the file and line, the CHANGELOG line, the commit or the release; "probably" is not done) |
merge-into:<cid> (the clearest, most-mentioned item of a cluster) | initiative:<slug> (an open
initiative's plan covers it; name the unit) | lesson (knowledge, not machinery) | build (layer core,
pack, workspace or another repo; one concrete change; effort and impact) | obsolete (what it is about
no longer exists; evidence) | keep (the question). Check the core and pack CHANGELOGs, the code, task
files and earlier reviews' Applied sections. Write <scratch>/maintenance/proposals.json:
{ proposals: [{ cid, action, target, evidence, suggestion, effort, impact, confidence }], clusters: [...] }.
```

## Rules and memories

```text
The rules loaded into every session: the workspace CLAUDE.md and its imports, .claude/rules/*.md,
and the Claude memory index MEMORY.md with its files. Map each distinct rule or stated fact to every
place it lives (CLAUDE.md chain, memory, lesson, rules). Flag duplicates (say the one home that should
keep it: a rule tied to a tool call is best as a guard or a tool-triggered lesson, a topic fact as a
triggered lesson, a rule every session needs in CLAUDE.md), contradictions (quote both, check which is
current) and stale facts. For each memory file: keep | migrate to a lesson (is it a pending memory
candidate?) | merge into a lesson | retire as stale. List rules better enforced by code (a hook, a
guard, a script check). Write <scratch>/maintenance/rules.json: { rules: [...], memories: [...],
codeInsteadOfText: [...] }.
```

## Project knowledge and the shared sources

```text
Read <core>/docs/project-context.md. The registry is <workspace>/project-context.yaml; the report's
"projects" section has each project's purpose, source counts and the listed sources' status. Agents
read a project's knowledge through project_get, knowledge_search, knowledge_read and project_context
(read-only; GET /api/project-context on the dashboard works too).
1. Shared sources (owner shared, or listed with sharedWith): read each whole. List every statement
   the reference facts or the current code contradict; draft the exact old text (unique in the file),
   the new text and the reason, one entry or row each.
2. Each project's own sources in scope: search for the changed facts and the report's stale phrases;
   report hits that would mislead an agent today. Old session summaries are records: flag one only when
   it states a current instruction that is wrong; prefer fixing READMEs and intel.
3. Coverage: untagged content that belongs to a project, projects without a purpose, knowledge several
   projects need that one owns (a candidate for sharing), missing relationships.
4. Lessons and projects: which lessons each project's agents most need, and whether a source should
   cite a lesson id. Do not propose project: tags on lessons (a lesson would get one owner).
Write <scratch>/maintenance/knowledge.json: { sharedUpdates: [{ sourceId, path, oldText, newText,
reason, checked }], projectUpdates: [{ project, ... }], tagging: [{ path, project, reason }],
registry: { purposes, shares, relationships }, notes: [...] }.
```
