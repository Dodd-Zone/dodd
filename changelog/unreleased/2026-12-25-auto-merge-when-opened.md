---
type: Changed
summary: "Agents turn on auto-merge when they open a pull request, so it merges as soon as its checks and its review are there"
---

## What changed
- `dodd:ship` puts `gh pr merge --auto` next to `gh pr create`. Before, the page asked for it at the end, and a finished pull request waited for somebody to press merge.
- The page names the condition: the base branch requires the checks and a review. Without them an agent asks the user first, as before.
- A pull request that has to wait stays a draft, and the base branch is merged in for a conflict only, not because it moved.
