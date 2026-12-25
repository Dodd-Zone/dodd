---
type: Changed
summary: "Agents ask once, when they open a pull request, whether it may merge by itself, and no longer a second time when it is ready"
---

## What changed
- `dodd:ship` asks for the merge when the pull request is opened and turns on auto-merge with that yes. Before, the question came at the end, and a finished pull request waited for the answer.
- Without a yes nothing merges, as before. The yes covers the pull request as described; when it later does something else, the agent turns auto-merge off and asks again.
- The page names the condition: the base branch requires the checks and a review. The base branch is merged in for a conflict only, not because it moved.
