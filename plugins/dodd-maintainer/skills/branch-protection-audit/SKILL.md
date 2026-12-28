---
name: branch-protection-audit
description: |
  Before a branch-protection or Ruleset change (required checks or reviews), find PRs that could never satisfy a required check and automations that push to the branch and would be blocked. Use when the user is about to change branch protection, says "audit branch protection", "will this check ever fire for this PR", "what would this protection change break", or a PR waits on a check that never runs. Not for why one existing check failed.
metadata:
  version: "1.0.0"
  domain: dodd
  tags: [github, branch-protection, rulesets, ci, audit, dodd]
---

# Branch Protection / Ruleset Change Audit

## Purpose

Applying a required-status-check or required-review rule (classic branch protection or a GitHub Ruleset) is easy to get subtly wrong: a required check whose producing workflow only fires on certain paths/branches leaves some PRs stuck waiting forever, and an automation that pushes directly to the target branch (a reverse-sync workflow, an auto-merge bot, a DSL-promotion job) can get blocked by a review requirement it was never scoped to satisfy. Both failure modes are invisible until the first PR or automated push hits them. This skill traces both **before** the change is applied.

It came out of a hardening pass that was audited by hand, carefully, once, and was reinforced when a GitHub Ruleset silently replaced classic branch protection on a repo, undocumented, while the repo's own guide still described the old mechanism.

## When to Use

- Before adding or changing a required status check on a repo's branch protection or a Ruleset
- Before adding or changing a required-review rule on a branch that automations push to directly
- When a PR is stuck "waiting on a check" that never seems to run, and you need to know why before deciding whether that's a bug or working as designed
- When onboarding a new repo to a protection scheme similar to one used elsewhere (e.g. a settings-branch or `gh-pages` promotion-PR pattern)

## When NOT to Use

- Diagnosing why one specific, already-required check failed on one specific PR — that's ordinary CI debugging, not a protection audit
- Repos with no plans to change branch protection

## Inputs

| Input | Description | Default |
|-------|--------------|---------|
| `repo` | `owner/repo` to audit | required |
| `target_branch` | The branch protection/ruleset applies to | `master`/`main` (ask if ambiguous) |
| `proposed_checks` | The required status-check name(s) being added, if known | ask if not given |
| `proposed_reviews` | Whether a required-review rule is being added/changed | ask if not given |

## Steps

### 1. Confirm the real current protection mechanism

Don't assume classic branch protection — GitHub Rulesets can silently coexist with or fully replace it, and a repo's own docs can be stale about which is in effect (confirmed once this cycle). Check directly:

```
gh api repos/<repo>/branches/<branch>/protection 2>&1
gh api repos/<repo>/rules/branches/<branch>
```

Report which mechanism(s) are actually active, not what any doc claims.

### 2. Enumerate every workflow that could produce the proposed required check(s)

List `.github/workflows/*.yml`. For each workflow whose `name:` or a job name matches a proposed required check:

- Record its trigger block (`on:`) verbatim — `push`, `pull_request`, `workflow_dispatch`, path filters (`paths:`/`paths-ignore:`), branch filters.
- Determine: would this trigger fire for **every** PR targeting `target_branch`, or only for PRs touching certain paths/branches? A required check tied to a path-filtered trigger will leave any PR that doesn't touch those paths permanently "pending" — GitHub has no built-in way to distinguish "will never run" from "hasn't run yet" for a required check.
- Flag any `workflow_dispatch`-only trigger for a required check — `workflow_dispatch` can't target a PR's own pre-merge branch if the workflow file isn't already on the default branch (see `mcp-integration-gotchas/README.md` GitHub Actions section).

### 3. Enumerate automations that push directly to `target_branch`

Search for anything that pushes to the branch outside normal PR merge: reverse-sync workflows, DSL/config promotion jobs, auto-merge bots, dependency-update bots, `gh-pages`-style mirror pushes. For each:

- Confirm whether its token/actor is already bypass-listed for the proposed required-review rule (classic protection's "restrict who can push" allowances, or a Ruleset's bypass list).
- If not listed, the automation will start failing the moment the new rule is applied — decide whether to bypass-list it or redesign it as a promotion-PR (the `auto-commit branch → reviewed promotion PR → auto-backmerge` pattern, proven on a CI-settings branch and on `gh-pages`).

### 4. Output the checklist

```markdown
## Branch protection audit — <repo>@<target_branch>

**Current mechanism:** classic protection | Ruleset | both (details)

### Required-check trigger coverage
| Proposed check | Producing workflow | Fires on every PR to <branch>? | Risk |

### Direct-push automations
| Automation | Bypass-listed? | Action needed |
```

## Output

A checklist (as above) presented to the user before the protection/ruleset change is applied — not automatically applied itself, since the decision of how to resolve each flagged risk (bypass-list vs. redesign vs. accept) is the user's to make.
