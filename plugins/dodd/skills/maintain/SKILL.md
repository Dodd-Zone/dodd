---
name: maintain
description: "Monthly review of the lessons, both queues, proposals, rules and memories, project knowledge and stale content, starting from the maintenance-review job's report; it suggests on every queued item and changes things only with the user's yes. Use when the user says \"maintenance review\", \"monthly review\", \"clean up the lessons / proposals / knowledge\", \"audit the queues\", \"is the knowledge stale\". Not for turning session logs into candidates: that is dodd:improve."
---

# Dodd monthly maintenance

The learning loop collects lessons, candidates and proposals; projects collect knowledge. Without a review they go stale and pile up: candidates wait for months, proposals that shipped stay open, lessons contradict each other or the rules, and a shared registry keeps an old fact that every project's agents read. This skill does that review. The free `maintenance-review` job (module `dodd-improve`, the 1st of each month) does the mechanical part; this skill does the judgment.

`<core>` is the core checkout (the `DODD_CORE` environment variable, else `dodd-core` beside the workspace folder), `<workspace>` the workspace, `<scratch>` the session's scratchpad.

## Rules that are not optional

1. **Snapshot before the first write.** Copy `<workspace>/.dodd/lessons/queue.json`, `<workspace>/.dodd/proposals/queue.json` and the Claude memory folder (`lessons.mjs` prints it: the `memoryDir` of `docs/lessons.md`) to `<workspace>/.dodd/backups/<YYYY-MM-DD>-maintenance/`. Accepting or merging a memory candidate rewrites the memory file, and git does not hold it.
2. **Write the live queues and lessons only with the installed core** (`node <core>/ops/scripts/lessons.mjs`, `proposals.mjs`, or its library). Never with a worktree's unreleased code.
3. **A suggestion decides nothing; a decision needs the user's yes.** Record suggestions freely. Accept, merge, reject, retire, supersede, done, content edits, registry and tag edits, deletions: only after the user agrees to that kind of change, and report what was applied.
4. **Verify by hand before anything irreversible or high-impact:**
   - a reject (never offered again);
   - a retirement or a supersede;
   - a claim that a lesson is false (reproduce it);
   - a `done` (cite the commit, PR, release or file);
   - a correction to a shared source (every project it is shared with reads it).

   An audit agent's result is a claim until you check it.
5. **After any lesson or trigger change:** run `node <core>/ops/scripts/lessons.mjs validate`, and `lessons.mjs match --tool <tool> --input "<command>"` on a few real command shapes. The tool injection cap is 800 characters, so a broad lesson can push the right one out. Good shapes:
   - a commit;
   - a PR create;
   - an HTTP call to an internal service;
   - an MCP search.
6. **Never print secret values.** Report key names only.
7. **Never edit a read-only mirror** of other repos (the workspace's CLAUDE.md names them).
8. **Commit with the committer:** `node <core>/ops/scripts/commit-content.mjs --paths <paths>`. Open a PR only when the user asks. Then sync the shared checkout right after the merge: the same files are uncommitted there, and a pull refuses them.

## Steps

### 1. Start from the report

- **Read** the newest `content/ops-runs/maintenance-review/YYYY-MM/YYYY-MM-DD-maintenance-review.json`, or run `node <core>/ops/scripts/lessons.mjs review --json` for a fresh one.
- **Find the previous review:** the newest `content/ops-runs/dodd-maintain/*/*-dodd-maintain.md`. Its date is `<since>`.
- **Build the reference facts:** what changed since `<since>`:
  - lessons rewritten, superseded or retired (`git log --since <since> -- content/vault/lessons`);
  - decisions in `content/vault/decisions/`;
  - edits to the CLAUDE.md files and `.claude/rules/`;
  - core and pack releases (their CHANGELOGs).

  The audits check the rest of the knowledge against these.

### 2. Decide the scope

- **By default,** audit what the report flagged plus everything created or changed since `<since>`:
  - queue items by `created`;
  - lessons by `last_verified` and file time;
  - proposals by `created`;
  - knowledge files by file time;
  - the shared sources always;
  - always also what the user asked to change: `lessons.mjs queue` and `proposals.mjs list` say so on the item ("the user asks for changes"), `knowledge_update_list` in `changesAsked`. Answer each note once: an improved draft in the suggestion, or a new knowledge proposal without `apply` (the user wants to see it). The note stays on the item, so check first: a candidate or an idea whose suggestion does already what the note says, and a knowledge update with a newer proposal for the same file, are answered.
- **Read the whole store** only when the user asks for a full review. It costs far more tokens.

### 3. Audit, read-only

- **Areas:**
  - lessons;
  - lesson candidates;
  - proposals;
  - rules and memories;
  - project knowledge with its shared sources.
- **How:** for a large scope, give each area to a read-only subagent with its brief from `references/audit-briefs.md`, filled in with the paths, `<since>`, the reference facts and the flagged items. Each writes one JSON result to `<scratch>/maintenance/`. For a small scope, do it in this session.
- **The audits draft; they never decide.** Tell each one so, and never to write anything but its result file.

### 4. Verify

Check the claims rule 4 lists yourself, plus anything the audits disagree on. Correct the report where an audit was wrong.

### 5. Leave suggestions

Write one JSON list per queue and record it with the installed core:

```bash
node <core>/ops/scripts/lessons.mjs suggest --file <scratch>/maintenance/lesson-suggestions.json --by "dodd:maintain <date>"
node <core>/ops/scripts/proposals.mjs suggest --file <scratch>/maintenance/proposal-suggestions.json --by "dodd:maintain <date>"
```

- **Lesson candidates:** `accept` (with the improved draft, its tested triggers, `detail`, and `guard` when a tool call should ask), `merge` (target: the lesson id, or the id a cluster leader will get), `reject` (obsolete; the evidence goes in the note), `tool-fix` (the right answer is code or config; say where) or `keep` (the question that decides it).
- **Proposals:**
  - `done` with its evidence (only high-confidence ones; the rest as `done` suggestions to check);
  - `merge` into the clearest item of a cluster;
  - `lesson`;
  - `issue` or `task` (with layer, effort and impact);
  - `reject` when obsolete;
  - `keep` with the question.
- **Each suggestion** is one or two sentences the user reads to decide in Review.

### 6. Draft knowledge corrections

- **For each statement in a project source or a shared source that is now wrong,** draft the exact old text (unique in its file) and the new text, with the reason.
- **The knowledge-update flow** (`knowledge_propose_update`) takes one changed block per proposal. With `apply: true` a correction that a check proves is in place at once; without it, and always for files with rules, it waits in Review for the user. Once one proposal for a source is applied, every other pending one for it conflicts.
- **So:** propose small sources one update each. For a large registry with many corrections, ask the user whether to edit it directly, reviewed as one git diff.
- **Treat old session summaries as records.** Correct one only when it states a current instruction that is wrong.
- **Registry and tags:** propose `project-context.yaml` changes (purposes, sharing, relationships) and `project:` tags for untagged content in the report.

### 7. Write the report

- **Where:** `content/ops-runs/dodd-maintain/YYYY-MM/YYYY-MM-DD-dodd-maintain.md`, like other job reports. The suggestion and correction files stay in `<scratch>/maintenance/`; the report names what they held.
- **What it holds:**
  - **findings by area,** each with its evidence;
  - **what was suggested** (counts by action);
  - **what needs the user's decision,** grouped by kind with counts: lesson edits, accepts and merges, rejects, retirements, done items, knowledge corrections, registry and tags, deletions;
  - **security notes**, such as a secret seen in a log (key names only);
  - **contradictions that live in other repos** (the core's `CLAUDE.core.md`, a pack fragment, a generated block), to fix there.
- **Machinery gaps:** put them in an `improvement-candidates` block, with `detail`.
- **New knowledge:** put it in a `lesson-candidates` block.

### 8. Ask, then apply

- **Ask** which kinds of change to apply.
- **Apply each kind** with the installed core:
  - `lessons.mjs accept`, with `--use-suggestion` or a `--draft-file`;
  - `lessons.mjs merge`, `lessons.mjs reject` and `lessons.mjs escalate <id> 5` for a guard;
  - frontmatter edits through the library's `editFrontmatter`;
  - `proposals.mjs done`, `proposals.mjs merge` and `proposals.mjs reject`;
  - content edits, each applied only where its old text appears exactly once;
  - registry edits with a YAML editor that keeps comments.
- **Then** run `lessons.mjs validate` and the `match` checks, and re-run `lessons.mjs review` to see the findings drop.
- **Commit** with `commit-content.mjs --paths`, staging only what this review changed: other sessions leave their own changes in the workspace.
- **Cleanup candidates** (old backups, empty folders, session folders without a summary, large files) are never deleted without the user naming them.

## Output

| Output | Where |
| --- | --- |
| The report | `content/ops-runs/dodd-maintain/YYYY-MM/YYYY-MM-DD-dodd-maintain.md` |
| Suggestions | On the queue items (Review shows them) |
| Knowledge updates | Applied ones: Review's history. The rest: Review, `/review?kind=update` (read and apply) |
| Applied changes | Lessons, queue decisions, content, `project-context.yaml`, committed |

## Acceptance

- [ ] The snapshot exists before the first write.
- [ ] Every queued item in scope carries a suggestion with a reason.
- [ ] Every irreversible or high-impact claim was checked by hand, and the report says how.
- [ ] Nothing was decided or deleted without the user's yes.
- [ ] `lessons.mjs validate` is clean, and the `match` checks give the intended lessons.
- [ ] The report lists what is left for the user and what belongs to other repos.
