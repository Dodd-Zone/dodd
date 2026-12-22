---
type: Fixed
summary: "pack-batch can release merged packs again — pack-batch --release no longer refuses every merged release PR with \"unexpected merge parents or tree\"."
---

## What changed
`tree()` in `ops/scripts/lib/pack-github.mjs` read `git/trees/<commit>`, and GitHub echoes the
requested commit SHA there, so a batch row recorded the head commit as its tree. The merge check
compared that against the merge commit's real tree and always failed. `tree()` now reads the
commit's tree SHA from `git/commits/<sha>` first. `writeBranch` also sends that real tree as
`base_tree`. The selftest stub now answers like GitHub, and the release path fails on the old code.
