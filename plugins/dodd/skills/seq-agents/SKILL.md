---
name: seq-agents
description: Run a synthesis task through N sequential sub-agents using the Sequential coordination protocol from Dochkina (arXiv:2603.28990) — fixed order, loose roles, explicit abstention, optional judge synthesis. Use for research synthesis, code review, investigations, audits — any task where later agents' work should build on earlier agents' findings. DO NOT use for independent parallel lookups (reading unrelated files, separate API calls).
status: graduated
graduated: 2026-04-19
location: plugins/dodd/skills/seq-agents (lab copy retained at labs/sequential-agent-harness/ as development head)
---

# Dodd Sequential Agents

## Purpose

Orchestrate N sub-agents in a fixed sequence, where each agent sees all prior agents' completed outputs and autonomously chooses its own role (or abstains). A final judge agent synthesizes. Backed by Dochkina (arXiv:2603.28990v1) — Sequential protocol beats parallel-with-fixed-roles (+14%) and fully-autonomous-parallel (+44%) across 25K tasks.

## When to Use

- Code reviews of non-trivial diffs.
- Research synthesis — multiple angles on one question.
- Investigation write-ups — each agent adds a dimension to the RCA.
- Cross-project audits.
- Threat modeling, post-mortems, any converging-on-one-answer task.

## When NOT to Use

- Independent parallel lookups — read four unrelated files, query three separate APIs. Use parallel `Agent` calls instead.
- Tight-turnaround interactive coding — Sequential is O(N) in latency.
- Weak-model workers. Per paper's capability threshold — use Opus or Sonnet for workers, never Haiku.

## Invocation

`/dodd:seq-agents <task description>`
`/dodd:seq-agents --size 5 <task description>`
`/dodd:seq-agents --no-judge <task description>`

Defaults: `size=4`, `with_judge=true`.

## How It Works

### Step 1 — parse args

Extract the task description, team size (default 4, max 6 — cap is hard, do not exceed), and whether to run the judge (default yes). If the user provides context (e.g. a specific file path or diff), include it verbatim in the task.

### Step 2 — initialize history

`history = []` — an ordered list of `{agent_i, role, output}` or `{agent_i, role: PASS, reason}` entries.

### Step 3 — sequential worker loop

For `i` in `1..N`:

1. Build the worker prompt by filling the template at `prompts/worker.md`:
   - `{i}` → current agent index (1-based)
   - `{N}` → total team size
   - `{task}` → the task from args
   - `{formatted_history}` → formatted list of prior contributions (see format below)

2. Call `Agent` with:
   - `description`: `"Sequential worker {i} of {N}"`
   - `subagent_type`: `general-purpose`
   - `name`: `seq_worker_{i}`
   - `prompt`: the filled worker prompt

3. Parse the result. Expected formats:
   - `ROLE: PASS` + `REASON: <text>` — worker abstained.
   - `ROLE: <role-name>` + `CONTRIBUTION:` + `<text>` — worker contributed.

   **Parser contract (two tiers):**
   - **Strict (preferred):** the response begins with `ROLE:` on the very first line, no preamble. Count this toward the SKILL.md graduation criterion (≥90% strict parsing).
   - **Tolerant (fallback):** a `ROLE:` line appears anywhere on its own line within the response. Strip everything before it; keep the rest. This path is accepted by the orchestrator but does NOT count toward the strict parsing rate. Log a warning for the run telemetry — 2+ tolerant parses in a row means the prompt is drifting and needs hardening.

   If neither strict nor tolerant parsing succeeds (no `ROLE:` line at all), treat as a contribution under role `"unformatted"` — log the issue but keep the output. Do not re-prompt the worker.

   **Known failure mode from run 1 (2026-04-19 bank A/B):** 2 of 3 workers wrote reasoning preamble ("Let me commit to the role…") before the `ROLE:` line. The tolerant parser accepted it, but strict parsing was 1/3. Worker prompt was hardened 2026-04-19 with a "CRITICAL FORMAT RULE" section + good/bad examples at the top. If strict parsing rate stays below 90% after the hardening, escalate: add a one-shot example of the *full* output in the prompt, not just the format header.

4. Append to `history`.

### Step 4 — judge (optional)

If `with_judge` and at least one worker contributed:

1. Build the judge prompt from `prompts/judge.md`, filling `{task}` and `{formatted_history}`.
2. Call `Agent` with:
   - `description`: `"Judge synthesis"`
   - `subagent_type`: `general-purpose`
   - `name`: `seq_judge`
   - `prompt`: the filled judge prompt

3. The judge returns `FINAL ANSWER:`, `SCORECARD:`, and `NOTES:`. Return this to the user verbatim.

If all workers abstained or `with_judge=false`, return the raw history formatted for the user.

### Step 5 — log the run

Write to `labs/sequential-agent-harness/runs/YYYY-MM-DD-<slug>/run.md`:
- Task (verbatim)
- Per-worker: role chosen (or PASS + reason), output token count estimate, wall time
- Judge scorecard
- Abstention rate
- Notes on parsing failures or anomalies

Keep this log — it's the evidence for whether the pattern is paying its cost. Review after 5 runs against the graduation criterion in the lab README.

## History Format

When feeding history to worker `i+1`, format the prior entries like this:

```
## Prior contributions

### Worker 1 — role: Security reviewer
<worker 1's CONTRIBUTION block, verbatim>

### Worker 2 — role: PASS
Reason: <one-sentence reason>

### Worker 3 — role: Performance reviewer
<worker 3's CONTRIBUTION block, verbatim>
```

Do not summarize or truncate prior outputs — the paper's key finding is that agents need *completed outputs*, not summaries or intentions. If total history exceeds ~50K tokens, cap team_size at 4 and consider whether the task is too large for this pattern.

## Design Invariants

These are load-bearing. Do not drift:

1. **Fixed order** — agent `i` always runs after agent `i-1`. No dynamic reordering.
2. **Workers see completed outputs, not intentions or plans.** This is why Sequential beats Broadcast/Shared per the paper.
3. **Loose roles.** The orchestrator never suggests a role to the worker. The worker decides from the task + history.
4. **Abstention is a valid terminal.** If a worker returns PASS, move on. Do not re-prompt for a "real" answer.
5. **Model class for workers: Opus or Sonnet.** Haiku is below the capability threshold. If asked to run with Haiku, refuse and explain why.
6. **Team size ≤ 6.** Hard cap for context reasons.

## Graduation Criterion

**Graduated 2026-04-19** on Phase-5 mission criterion (≥1 new High-severity finding vs single-agent baseline — actual: 8 new Highs on bank Phase-D A/B). Full log at `labs/sequential-agent-harness/runs/2026-04-19-bank-phase-d-variant/run.md`.

**Still-open sub-criteria** (for confidence in the pattern, not blocking use):

- [ ] At least 2 of ≥3 runs surface a net-new High vs baseline. **Status:** 1/1 passed on first run. Need 2 more runs to confirm it's not a one-off.
- [ ] Abstention rate is non-zero across runs (confirms the self-pruning half of the mechanism actually fires). **Status:** 0/3 on run 1 — task was genuinely 3-lens-wide, so this is inconclusive, not negative. Deliberate test needed: run on a small task (single-file review, ~200-line patch) where one worker *should* PASS.
- [ ] Parsing success rate ≥ 90% strict across runs. **Status:** 1/3 strict on run 1 (tolerant was 3/3). Prompt hardened 2026-04-19 with explicit format rule + good/bad examples. Needs measurement on run 2.

**Reversal conditions (restated from ADR):** if over the next 5 runs the pattern fails to surface material findings the single-agent baseline misses, OR abstention stays 0/N across runs, OR strict parsing stays below 90%, revisit per `vault/decisions/sequential-agent-pattern/README.md`. The pattern is a hypothesis we've tested once with a strong result — treat accordingly.
