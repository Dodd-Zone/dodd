---
type: Fixed
summary: "The council reporter reads large GitHub answers — the merge queue no longer stands still"
---

## What changed
- **Merge queue:** when GitHub's comparison of a pull request's base with `stage` was larger than 1 MB, the `council-queue-reporter` job could not read it and posted no `dodd/council` status, so the merge group waited until the queue gave up. Every maintenance script that runs `gh` through `lib/gh.mjs` now reads answers up to 256 MB.
