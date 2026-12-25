---
name: seq-agents
description: Run a synthesis task through N sequential sub-agents using the Sequential coordination protocol from Dochkina (arXiv:2603.28990) — fixed order, loose roles, explicit abstention, optional judge synthesis. Use for research synthesis, code review, investigations, audits — any task where later agents' work should build on earlier agents' findings. DO NOT use for independent parallel lookups (reading unrelated files, separate API calls).
location: plugins/dodd/skills/seq-agents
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
   - **Strict (preferred):** the response begins with `ROLE:` on the very first line, no preamble.
   - **Tolerant (fallback):** a `ROLE:` line appears anywhere on its own line within the response. Strip everything before it; keep the rest. Log a warning: 2+ tolerant parses in a row mean that the prompt needs hardening, with a one-shot example of the *full* output.

   If neither strict nor tolerant parsing succeeds (no `ROLE:` line at all), treat as a contribution under role `"unformatted"` — log the issue but keep the output. Do not re-prompt the worker.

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

Write to the current mission's `evidence/seq-agents/YYYY-MM-DD-<slug>.md` (with no mission, `content/missions/general/evidence/seq-agents/`):
- Task (verbatim)
- Per-worker: role chosen (or PASS + reason), output token count estimate, wall time
- Judge scorecard
- Abstention rate
- Notes on parsing failures or anomalies

Keep this log: after five runs it shows whether the pattern pays its cost, against a single agent on the same kind of task.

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
