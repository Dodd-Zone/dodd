---
type: Changed
summary: "Parallelize six slowest serial ops selftests via --part concurrent dispatch"
---

## What changed
- `ops/scripts/release.selftest.mjs`, `supervised-start.selftest.mjs`, `commit-content.selftest.mjs`, `train.selftest.mjs`, `publish-release.selftest.mjs`, `migrations.selftest.mjs`: adds `--part` concurrent section dispatch across isolated temp workspaces with 100% check-count parity (500/500 checks preserved; `--part all` runs single-process).
