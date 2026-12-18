---
type: Added
summary: Run path-selected local checks with ci-local --changed
---

## What changed

`node ops/scripts/ci-local.mjs --changed` runs typecheck and the applicable
self-tests. It includes staged, unstaged and untracked changes and accepts
`--base <ref>` to override `origin/stage`.
