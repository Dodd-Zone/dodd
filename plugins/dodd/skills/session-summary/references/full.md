# The full session log (on request)

Read this only when the user asks for a full or detailed log, or before a `dodd:improve` review. The default log is the lean `summary.md` (schema 3) in `../SKILL.md`. A full log adds two files beside `summary.md`. When `interaction-log.md` exists it is the folder's log, so the full log's `summary.md` carries **no** YAML block (the friction list lives here only and is never counted twice).

Write both files with `session_log_write` (`kind: "learnings"` and `kind: "interaction-log"`) when the tool is available, else with `dodd log write --kind learnings` and `--kind interaction-log` (`../SKILL.md`, step 3).

## 1. Write `learnings.md`

```markdown
---
type: session-learnings
date: YYYY-MM-DD
session: YYYY-MM-DD-<slug>
---

# Learnings — <Session Title>

## Patterns observed

### 1. <Pattern name>

<2-4 sentence description of the pattern: what trigger, what response, what works, what doesn't. Be specific — paraphrase from this session, don't invent generic principles.>

**Candidate skill:** `dodd-<name>` — <one-line description of what it would wrap>. (Omit if no skill makes sense.)

### 2. ...

## Tooling friction worth memorializing

### <Tool> — <one-line symptom>

<Symptom + cause + workaround.>

**Lesson:** <`recurrence-of: <id>` when an existing lesson covers it, or a `lesson-candidate` in interaction-log.md when none does. Lessons, not memory files or the gotchas README, are where reusable knowledge goes now: they are injected into sessions automatically.>

## Project implications

<If this session illuminates work on another Dodd project (DepSight, framework adoption, a sibling code project), surface it here with a concrete link.>

## Process-quality signals

<What worked well about the session itself — clean handover, healthy iteration count, user redirected and was right, etc. Useful for retrospectives.>
```

Sections are optional. Skip empty ones. The minimum useful `learnings.md` is one pattern + one tooling-friction entry.

## 2. Write `interaction-log.md`

```markdown
---
type: interaction-log
schema: 2
date: YYYY-MM-DD
session: YYYY-MM-DD-<slug>
session_id: <this session's id, the same value as in summary.md (CLAUDE_CODE_SESSION_ID); leave the line out if it is empty>
---

# Interaction Log — <Session Title>

Structured friction signals for the learning loop. Format follows the Dodd signal taxonomy (session-summary Step 6).

\`\`\`yaml
skills-used:
  - skill: <skill-name>
    plugin: <plugin-name, e.g. "dodd", or "claude-code" for built-ins>
    role: <one-line role in this session>
    outcome: success | success-with-correction | failure | abandoned
    notes: |
      <Optional multi-line notes. Include if outcome != success.>
\`\`\`

\`\`\`yaml
agents-used:
  - agent: <agent name as dispatched, e.g. "dodd:admin">
    dispatch: auto | manual
    role: <one-line role in this session>
    outcome: success | success-with-correction | failure | abandoned
    notes: |
      <Optional. Note any gap between the agent's written instructions and what the task actually needed —
       stale reference, missing scenario, wrong tool scope. This is what feeds dodd:improve's "agent" proposals.>
\`\`\`

If no agent was dispatched, write `agents-used: []` — unless the task actually fell inside an existing agent's
stated scope and wasn't routed to it. In that case, log a `missed-agent-dispatch` friction-signal instead (see below)
so the agent's `description`/trigger phrasing can be sharpened later.

\`\`\`yaml
friction-signals:
  - type: tooling-limit | wrong-direction | iteration-on-content | convention-mismatch | workaround | retry | assumption-fail | scope-creep | missed-agent-dispatch | user-correction | missing-context
    skill: <skill-or-tool-id, or agent-name for missed-agent-dispatch>
    severity: low | medium | high
    what: <one-line description of the friction>
    root-cause: <one-line root cause>
    improvement: <one-line concrete improvement>
    recurrence-of: <optional: the id of an existing lesson (content/vault/lessons/<id>/) this repeats>
    injected: <optional, with recurrence-of: true if the lesson was in your context before the problem happened, false if not (or only after)>
    lesson-candidate:            # optional: a new lesson this signal teaches (none exists yet)
      title: <short title>
      summary: <one sentence, at most 240 characters: the symptom and the fix; this is what gets injected>
      category: action | topic | behaviour | preference | reference
      severity: low | medium | high
      triggers:                  # optional; the reviewer can add them
        prompt: [<keywords>]
        tools: [<tool-name regexes, e.g. "^Bash$">]
      detail: <optional: the longer explanation for the lesson body>
\`\`\`

\`\`\`yaml
lesson-candidates: []            # optional: lessons not tied to one friction signal (same fields as lesson-candidate)
\`\`\`

\`\`\`yaml
improvement-candidates:          # optional: changes to Dodd itself this session suggests (machinery, not knowledge)
  - title: <short title, at most 160 characters>
    summary: <what to change and why, at most 600 characters>
    layer: core | pack | workspace | lesson | unsure   # where it belongs (core docs/shipping.md, "Where a change goes")
    evidence: [<paths or one-line facts from this session>]
    detail: |                    # optional, at most 2000 characters: the case the user decides on
      <What happened (the friction, with numbers), what to change and in which file or tool,
      why a reminder is not enough if it is a code fix, the effort, and how to check it worked.>
\`\`\`

## Clean execution signals

- <What ran cleanly. Brief bullets — these matter because they show the parts of the workflow that are working.>
```

**Friction-signal types (use the taxonomy):**

| Type | When to use |
|---|---|
| `tooling-limit` | MCP/tool returned token-cap, rate limit, malformed output |
| `wrong-direction` | Initial hypothesis or approach was wrong; corrected mid-session |
| `iteration-on-content` | Multiple drafting passes for the same artifact (typos, voice, framing) |
| `convention-mismatch` | Skill/tool default conflicts with workspace conventions |
| `workaround` | Known issue required a workaround; capture it for future use |
| `retry` | Same operation retried 2+ times before working |
| `assumption-fail` | Implicit assumption proved wrong (e.g., "logs are in standard index") |
| `scope-creep` | Investigation surfaced collateral bugs; original scope expanded |
| `missed-agent-dispatch` | A task matched an existing plugin agent's stated scope but wasn't routed to it (auto-dispatch didn't trigger, or a manual dispatch was skipped) |
| `user-correction` | The user corrected an assumption, a suggestion or an action |
| `missing-context` | Needed information wasn't available (not in the workspace, not in the prompt, not findable) |

These eleven are the only types schema v2 accepts; pick the closest one and say the rest in `what`. Every signal needs `what`, `root-cause` and `improvement`.

Before finalizing, reconcile summary/learnings tooling limitations, retries,
failures and user corrections with the structured signals. Do not turn ordinary
planned work into friction or invent events from unavailable telemetry. Preserve
historical records; log a later correction separately when needed.

Add an optional schema-compatible coverage block to new substantive logs:

```yaml
friction-coverage:
  status: complete       # complete | partial | unavailable | summary-only
  reconciled: true       # true only after comparing summary and learnings
  unrecorded: 0          # known events still omitted; not an inferred count
  note: Compared the session artifacts; all observed friction is recorded.
```

Use partial/unavailable when evidence is incomplete, explain why, and retain the
warning until addressed. Do not mark complete with known unrecorded events.
Older logs without this block remain valid. Trivial summary-only sessions need
no new interaction log. If there was genuinely no friction, write
`friction-signals: []` and explain the observed-none result in the coverage note
and "Clean execution signals".

**`improvement-candidates` (how ideas for Dodd start).** A change to Dodd's machinery this session suggests (a skill, a job, a page, a check, a rule) goes here, with the layer it belongs to: `core` (any install could use it), `pack` (org-specific), `workspace` (this install's config or content), `lesson` (it is knowledge, not machinery: prefer a `lesson-candidate`), or `unsure`. The `proposals-intake` job queues it, the same idea from another session counts as a mention, and the user decides on the dashboard's Review page: a core proposal issue, a task, a lesson candidate, done, or reject. The page shows the title, summary and `detail`, so write the `detail` for someone deciding without this session in front of them: the evidence, the concrete change and where, and how to check it. When a friction is a bug in a tool or script, propose fixing the tool here rather than a lesson that teaches the workaround. Don't open issues or edit the core for these yourself.

**A project's knowledge was wrong.** If the session found that a project source said something false (a mission README, a shared registry such as known-issues or the gotchas, anything `knowledge_search` returns for the project), correct it with `knowledge_propose_update` (core `docs/project-context.md`, "Deliberate knowledge updates"): with `apply: true` when a check proved it wrong, without it when the user should decide. Give the reason, and say in `summary.md` what was corrected and what waits for the user in Review. A lesson can still cover the pattern; the update fixes the source agents read.

**`lesson-candidate` (how new lessons start).** When a signal teaches something a later session should know, and no lesson covers it yet, add a `lesson-candidate` with a one-sentence `summary` that would help on its own. The `lessons-intake` job puts it in the queue, and the user accepts, merges or rejects it in the dashboard's Review. Nothing becomes a lesson without that decision. Don't write lesson files or memory files for these yourself.

**`recurrence-of` (the learning loop's success measure).** When a friction signal repeats a problem that already has a lesson, set `recurrence-of: <lesson id>`. Do this whether or not the lesson was injected this session. To find candidates, look at this session's lines in `.dodd/lessons/fired.jsonl` (each line has `session`, `event` and `lesson`) and search `content/vault/lessons/`. A recurrence of a lesson that *was* injected means the lesson is not working: say so in the signal's `improvement`. Set `injected: true` or `false` when you know whether the lesson's block was in your context *before* the problem. The fire log only shows that it fired somewhere in the session, so without this field a lesson that fired after the problem looks injected and gets a wrong escalation proposal. A lesson that exists but did *not* fire needs better triggers. Leave the field out when no lesson covers the problem. See `docs/lessons.md` in the core.

**Check the log before reporting done.** Run `node <core>/ops/scripts/lessons.mjs logs --file <path to this interaction-log.md>`. `<core>` is the Dodd core checkout: the `DODD_CORE` environment variable, else `dodd-core` beside the workspace folder. Fix every `ERROR` line and run it again. A v2 log that fails the schema is listed on the dashboard's Content health page.

