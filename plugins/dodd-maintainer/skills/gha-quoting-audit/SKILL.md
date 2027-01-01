---
name: gha-quoting-audit
description: |
  Flag `${{ }}` expressions interpolated directly into `run:` shell blocks of `.github/workflows/*.yml`, where a PR title, branch name or issue body can break the quoting or inject shell. Use when the user says "audit workflow quoting", "check for GHA injection risks", "why did this workflow crash on a weird PR title/branch name", or before merging a workflow that reads user-influenced values. Not for general workflow debugging.
metadata:
  version: "1.0.0"
  domain: dodd
  tags: [github-actions, security, quoting, injection, dodd]
---

# GitHub Actions `${{ }}` Quoting Audit

## Purpose

`${{ }}` inside a `run:` block is substituted as literal text by GitHub Actions **before** bash ever sees the line — it is not a shell variable. A value that can contain shell metacharacters, quotes, or newlines (a PR title, a branch name, a commit message, an issue body) substituted this way can break the intended command or inject arbitrary shell — this is an injection-adjacent bug class, not an ordinary shell-quoting mistake. It caused a real production bug this cycle: Schedule Bug Labeler crashed daily on 6 repos because a `${{ }}`-substituted value broke its `run:` step, root-caused and fixed via upstream PR #722 (`content/missions/2026-09-10-e2e-engineer-agent-rollout/sessions/2026-09-18-rollout-completion-and-hotfixes/`).

## When to Use

- Auditing an existing repo's workflows for this bug class
- Before merging a new or changed workflow that reads any value influenced by a PR/issue/branch/commit
- Debugging a workflow that fails only on certain PR titles, branch names, or commit messages (a strong signal for this exact bug)

## When NOT to Use

- General workflow logic debugging unrelated to `${{ }}` substitution inside `run:`

## Inputs

| Input | Description | Default |
|-------|--------------|---------|
| `repo` | Local path or `owner/repo` to audit | current repo if run from inside one |
| `paths` | Specific workflow file(s), if scoping to fewer than all | all of `.github/workflows/*.yml` |

## Steps

### 1. Collect every `run:` block across the target workflow(s)

For each `.github/workflows/*.yml`, extract every `run:` (single-line or block-scalar `|`/`>`) step.

### 2. Flag direct `${{ }}` interpolation inside a `run:` block

For each `run:` block, search for `${{ ... }}` appearing literally inside the shell text (not just referenced from an `env:` block above it). Flag every match. For each flagged occurrence, classify the substituted expression's source:

- **High risk** — substitutes a value an external actor can fully control: `github.event.pull_request.title`, `.head_ref`, `github.event.issue.title/body`, `github.event.comment.body`, a commit message, or anything derived from them.
- **Medium risk** — substitutes a value that's constrained but not fully free-form: a label name, a branch name matching a known internal pattern, a workflow input from `workflow_dispatch`.
- **Low/no risk** — substitutes a value the workflow itself fully controls (a hardcoded string, `github.run_id`, a prior step's own well-formed output).

### 3. Report each flagged occurrence

```markdown
| File | Line | Expression | Risk | Fix |
|------|------|-----------|------|-----|
| .github/workflows/x.yml | 42 | `${{ github.event.pull_request.title }}` in a `run:` bash step | High | Move to `env:`, reference as `"$PR_TITLE"` |
```

### 4. Propose the fix for each flagged occurrence

The standard fix is env-var indirection — move the expression to a step-level (or job-level) `env:` block, then reference it inside `run:` as a properly-quoted shell variable:

```yaml
- run: echo "Building $PR_TITLE"
  env:
    PR_TITLE: ${{ github.event.pull_request.title }}
```

This makes GitHub Actions pass the value through the environment (safe) instead of substituting it into the command text (unsafe) — the value can still contain anything, but it's inert as shell input now.

## Output

A per-repo report (as above) of every flagged `${{ }}`-in-`run:` occurrence, risk-classified, with the env-var fix proposed for each — presented for the user to apply, not auto-applied, since a workflow edit should be reviewed like any other CI change.
