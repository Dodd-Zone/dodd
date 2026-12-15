---
name: run
description: |
  Universal entry point for the Dodd workspace. Accepts any free-form prompt, classifies intent, routes to the correct Dodd folder or existing skill, and executes. Use this skill whenever the user says "/run", "dodd run", or gives a task that needs triaging across the Dodd workspace — research, ideas, experiments, project tracking, cross-project work, documentation, or any ambiguous request that could land in multiple places. Think of it as Dodd's front door: everything comes through here and gets sent to the right room.
metadata:
  version: "1.0.0"
  domain: dodd
  tags: [router, triage, entry-point, dodd, orchestration]
---

# Dodd Run

## Purpose

`dodd:run` is the command line of Dodd itself. The user gives a prompt, and this skill figures out what to do with it — which folder, which skill, which project, what format. It exists because Dodd has many moving parts (missions, labs, intel, vault, inbox, projects, sessions, cross-project work, the `dodd:*` skills plus whatever skill frameworks and org packs are installed, all under `content/`) and the user shouldn't need to remember the routing rules. They just say what they want and Dodd handles it.

This skill does NOT do the work itself when an existing skill or Claude Code feature already handles it. It classifies, routes, and delegates. When no existing skill fits, it executes directly — creating the right document in the right place with the right format.

## When to Use

- User says `/run <anything>` or `dodd run <anything>`
- User gives a task that could land in multiple Dodd areas and needs triage
- User wants something done but isn't sure which skill or folder applies
- Any ambiguous prompt where the right action depends on Dodd workspace context

## When NOT to Use

- User already invoked a specific skill (e.g., `/session-summary`, `/handoff`) — let that skill run
- User is working inside a sibling project and giving direct coding instructions — just do the work
- Simple file reads, git operations, or Claude Code native features — just do them directly

## How It Works

### Step 1: Classify Intent

Read the user's prompt and determine which category it falls into. There are two types of outcomes: **delegate to a skill** or **execute directly**.

**Check for clarity before doing anything else.** If the request is missing something you need to route or execute confidently — the target is genuinely ambiguous, a needed parameter is unstated (which mission, which environment, which repo, which of two similarly-named things), or the request could reasonably mean two different tasks — stop and ask **one** focused clarifying question before classifying, delegating, or executing. Don't guess and dispatch. This matters most before handing off to an **agent**: a fresh subagent run costs real time and tokens before its own confusion becomes visible, so resolve ambiguity here, at the router, not downstream inside the agent. If the ambiguity is minor and a reasonable default exists, it's fine to make the call, state the assumption in one line, and proceed — reserve the question for cases where a wrong guess would send the work to the wrong place entirely.

**Delegate to an existing skill when the match is clear:**

| Intent Signal | Delegate To |
|---------------|-------------|
| "summarize this session", "wrap up", "log this" | `dodd:session-summary` |
| "handoff", "continue later", "save context for next session" | `dodd:handoff` |
| "improve dodd", "review sessions", "what can we do better" | `dodd:improve` |
| Code review, CI analysis, test planning, PRs, security audits, Confluence/Jira/Slack lookups | The installed skill for it (an org pack's CLAUDE fragment names its framework's skills for these), or the MCP tools directly. Load the target project's CLAUDE.md first. |
| "what skills do we have for X" | List ALL matching skills — see "Skill Discovery" below |

When delegating, tell the user which skill you're handing off to and why, then invoke it.

**Delegate to an existing agent when the match is clear.** Agents (plugin agents, e.g. `dodd:admin`) are a different dispatch mechanism from skills — invoked via the Agent tool as a subagent with its own tool scope, not inline in this conversation. Each agent's scope is its own frontmatter `description`. `CLAUDE.core.md` ("Working in a session", Agents) names the core one, and an org pack's CLAUDE fragment lists its own. Keep this table in sync with those:

| Intent Signal | Delegate To (Agent) |
|---------------|----------------------|
| Dodd's own machinery — scheduled jobs, `apps/control-plane/`, the Dodd plugins' skills and agents, CLAUDE.md/content-tier conventions, repo hygiene | `dodd:admin` |

When both a skill and an agent could plausibly fit, prefer the **agent** for sustained multi-step work that needs its own domain-scoped tools and knowledge; prefer the **skill** for a short, well-defined in-conversation procedure.

**Briefing an agent before dispatch.** Unlike a skill (which runs inline with full conversation context), a freshly-dispatched agent starts with *zero* memory of this conversation. Before invoking one, gather the minimum it needs to act without rediscovering it: the relevant mission/session path if one applies, any directly-relevant vault/memory file paths already surfaced in this conversation, and the concrete ask. Write that into the Agent tool's `prompt` — don't hand off a bare one-line instruction and assume the agent's own frontmatter knowledge covers everything; it covers its domain's standing conventions, not this specific conversation's context.

Two specific things have gone wrong pulling that briefing together, worth checking for every time: **don't assert a claim to the subagent as settled fact unless you've verified it** — "X already works the way we want Y to" is exactly the kind of premise that feels safe to state but turns out false; either verify it first or flag it as unverified so the subagent knows to check rather than build on it. And **when pulling a "current state" fact from a mission doc for the brief, skim any related sibling mission's recent status/checklist for a supersession first** — an older mission's inline claim can be silently outdated by a newer sibling mission's completed work (see `feedback_cross_mission_supersession` in memory).

#### Skill Discovery

When the user asks about available skills, capabilities, or "what can Dodd do for X", you must search **all skill sources**, not just one namespace:

1. **Dodd skills** (`dodd:*`, plus any org pack's plugin skills) — the installed plugins' skills, as listed in the session
2. **Dodd agents** — `dodd:admin` plus any org pack's plugin agents, as listed in the session (don't trust a fixed list, it changes)
3. **Skill framework skills** — any framework installed alongside Dodd (an org pack's CLAUDE fragment says which)
4. **Plugin skills** (e.g., `skill-creator:*`) — skills from installed plugins
5. **Built-in Claude Code capabilities** — slash commands like `/simplify`, `/batch`, hooks, `schedule`, `loop`, plan mode, agent teams, etc. These aren't "skills" but they are capabilities the user can use
6. **MCP integrations** — Atlassian (Jira/Confluence), Slack, Figma, GitHub, Playwright — these provide tools, not skills, but are relevant when the user asks "what can I do with X"

List results grouped by source. Include the skill name and a short description for each. If the user asked about a specific domain (e.g., "testing"), filter to relevant matches across all sources.

The routing table above is a hint for common delegation targets — it is NOT an exhaustive catalog. When discovering skills, read the full list of available skills from the system (`dodd:*`, framework and plugin skills, etc.) and match by relevance to the user's query. Don't limit yourself to only what's mentioned in the delegation table.

**Execute directly when no skill fits — route to the correct Dodd folder:**

| Intent Signal | Action | Location |
|---------------|--------|----------|
| Research a topic, investigate, compare technologies | Record research | The relevant mission or project's knowledge folder |
| Quick idea, link, random thought, "capture this" | Drop a note | `content/inbox/` |
| "experiment with", "try out", "prototype", "lab" | Scaffold experiment | `content/labs/<name>/` using `content/labs/_template/` |
| Track a project, update a dashboard | Create/update tracker | `content/projects/<slug>/` |
| Record a decision, ADR | Create decision record | `content/vault/decisions/` using template |
| Record a learning, retrospective, post-mortem | Create/update learning | `content/vault/learnings/` |
| New initiative, multi-session investigation | Create mission | `content/missions/<slug>/` using `content/missions/_template/` |
| Cross-project task (mentions another project by name) | Enter project, load its CLAUDE.md, then execute | Target project directory |

### Step 2: Announce the Route

Before acting, tell the user in one line what you decided and where things will go. This is important — the user should always know which room Dodd is walking into.

Examples:
- "Recording this research in the relevant mission."
- "Delegating to `dodd:handoff` — you want to save context for the next session."
- "Entering `../fleet-client/` — loaded its CLAUDE.md. Will execute there."
- "Capturing to `content/inbox/` — quick note, can be sorted later."

If ambiguity about the *route* only surfaces here — the ask itself was clear, but you now see it could land in two different places — the same rule applies: ask **one** clarifying question, not ten. See "Check for clarity" in Step 1 for the more common case of catching this earlier.

### Step 3: Execute

**When delegating to a skill:** announce the delegation in one line, then invoke the skill. That's it — don't explain how the target skill works, don't list its steps, don't describe what it will do. The target skill handles itself. Keep delegation responses to 2-3 lines max.

**When creating documents directly**, follow these format rules:

#### Research documents
```markdown
# <Title>

> **Source:** <url or origin> | **Date:** YYYY-MM-DD
> **Summary:** <one paragraph — what this is and why it matters>

---

<content>
```

#### Inbox captures (`content/inbox/`)
```markdown
# <Short title>

**Captured:** YYYY-MM-DD
**Type:** idea | link | note | question

<content — keep it brief, this is raw capture>
```

#### Lab scaffolds (`content/labs/`)
Copy structure from `content/labs/_template/` and customize:
- `README.md` with hypothesis, setup instructions, and status
- Any starter files relevant to the experiment

#### Mission docs (`content/missions/`)
Missions are flat — one folder per mission at `content/missions/<slug>/`, with the lifecycle status (`draft`/`active`/`complete`/`on-hold`) set in the `status:` field of the mission `README.md` frontmatter, not encoded in the folder path. Use the `content/missions/_template/` folder structure with the frontmatter `status:` set to `draft`. Create `content/missions/<slug>/README.md` (and `evidence/`, `sessions/` subfolders as needed).

#### Decision records (`content/vault/decisions/`)
Use the `content/vault/decisions/_template/` folder (ADR format: Status, Context, Decision, Consequences). Create `content/vault/decisions/<slug>/README.md`.

#### Learnings (`content/vault/learnings/`)
```markdown
# <What We Learned>

**Date:** YYYY-MM-DD
**Context:** <what triggered this learning>

## Insight

<the actual learning — be specific and actionable>

## How This Changes Our Approach

<concrete impact on future work>
```

### Step 4: Cross-Project Inheritance

When the prompt targets a sibling project (e.g., "fix the flaky test in fleet-client"):

1. Read the target project's `CLAUDE.md` (or `AGENTS.md`) if it exists
2. Read the target project's `.claude/settings.local.json` if it exists
3. Announce: "Entering `<project>/` — loaded CLAUDE.md (<key conventions noted>). Dodd context remains active."
4. Execute the work following the target project's rules
5. If the work produces Dodd-relevant artifacts (research, decisions, learnings), route those back to the appropriate Dodd folder

### Step 5: Confirm Completion

After executing, confirm what was created and where:

> Created a research document in the relevant mission.

Or:

> Delegated to `dodd:session-summary` — session logged to `content/missions/<slug>/sessions/2026-03-26-claudefast-research/` (or `content/meta/sessions/`, or its initiative's `sessions/` in `content/meta/initiatives/`, for Dodd's own work).

## Key Principles

- **Delegate first.** If a skill exists for it, use that skill. Don't reinvent.
- **Don't duplicate Claude Code.** Native features (memory, agents, plan mode, git, file ops) are already available. Route to them, don't wrap them.
- **Clarify before dispatching, not after.** If the request is genuinely unclear — missing a needed parameter, ambiguous target, could mean two different tasks — ask **one** focused question before classifying or executing, especially before handing off to an agent (a fresh subagent run is expensive to unwind). If the ambiguity is minor, make the reasonable call, say what you assumed, and proceed.
- **Vault entries are evergreen.** Before creating a new learning or decision record, check if one already exists on the topic. Update it instead of duplicating.
- **Inbox is zero-friction.** Don't overthink inbox captures. Raw is fine. They get sorted later.

## Acceptance Criteria

- [ ] Checked for clarity before classifying — a genuinely ambiguous or underspecified request got one focused question, not a guess, before anything was dispatched
- [ ] Intent correctly classified from the prompt
- [ ] Routed to the right folder, delegated to the right skill, or dispatched to the right agent (with a self-contained brief, since agents start with no conversation context)
- [ ] User informed of the routing decision before execution
- [ ] Document format matches the conventions for its target folder
- [ ] Cross-project work loads the target project's CLAUDE.md first
- [ ] No custom solutions built for things Claude Code or existing skills already handle
