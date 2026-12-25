---
type: Changed
summary: "Agents can delete a finished branch — the git guard allows it in a base clone when the branch's work is proven to be in the default branch."
---

## What changed
- In a base clone, `git branch -d <branch> ...` goes through when the commit of each branch is an ancestor of the default
  branch of `origin`, as the clone knows it. Until now every deletion was refused there.
- Still refused: a branch that isn't proven merged (a squash or rebase merge is no proof), the default branch, `main`,
  `master`, `stage`, a branch that a worktree, a rebase or a bisect uses, and a deletion inside a longer call. The reason
  names the branch and the next step (docs/lessons.md, "The git guard").
- It works in Claude Code, Codex and Antigravity. In Codex the command must name the full folder
  (`git -C <full folder> branch -d <branch>`), because the hook isn't told in which folder the command runs.
- The Dodd plugin is version 0.17.6.

## Upgrade steps
- **Optional:** when the guard says that a clone doesn't know the default branch of origin, run
  `git remote set-head origin --auto` in that clone.
