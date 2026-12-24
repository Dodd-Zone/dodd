---
type: Fixed
summary: "Opening Versions no longer writes git's index in your pack folders"
---

## What changed
- To count local changes, Versions asks `git status` in the folders of Dodd and its packs. That command also wrote `.git/index` anew and could stand in the way of a git command of yours in the same folder. It now only reads.
