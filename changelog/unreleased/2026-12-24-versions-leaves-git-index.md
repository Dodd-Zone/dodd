---
type: Fixed
summary: "Opening Versions and the daily check for new releases no longer get in the way of git in your pack folders."
---

## What changed
- To count local changes, Versions and the daily release check both ask `git status` in the folders of Dodd and its packs. That command also wrote `.git/index` anew and could stand in the way of a git command of yours in the same folder. It now only reads. What the page and the `release-check` job report is the same.
