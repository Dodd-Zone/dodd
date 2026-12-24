---
type: Fixed
summary: "The daily check for new releases no longer writes git's index in your pack folders"
---

## What changed
- The `release-check` job looks for local changes with `git status` in the folders of Dodd and its packs. That look now only reads, so it can't stand in the way of a git command of yours in the same folder. What it reports is the same.
