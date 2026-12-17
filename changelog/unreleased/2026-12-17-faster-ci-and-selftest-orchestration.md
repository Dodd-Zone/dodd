---
type: Changed
summary: "Parallelize CI selftest groups and reuse the dashboard build during control-plane selftests"
---

## What changed
- Added a shared bounded worker pool (`ops/scripts/lib/parallel-runner.mjs`) and group runners (`ops/scripts/ci-parallel-packages.mjs`, `ops/scripts/ci-parallel-hooks.mjs`, `ops/scripts/ci-parallel-checks-scripts.mjs`, `ops/scripts/ci-parallel-dashboard-scripts.mjs`) wired into `.github/workflows/ci.yml` while preserving all `CI_GROUPS` path gates, the Node 24/26 `checks` matrix, and the macOS CI block.
- Flattened multi-part `--part` selftests (`upgrade-txn`, `pipeline`, `supervised-start`, `train`, `commit-content`, `release`, `publish-release`) into their parent pools to remove nested process oversubscription, and scheduled `versions.selftest.mjs` after the heavy git/artifact wave to avoid Windows rename-blocker contention.
- Built `@dodd/control-plane` before `selftest` in `checks-dashboard` so `pack-routes.selftest.mjs` reuses `.next` when present (falling back to `next dev` otherwise), reordered `apps/control-plane/package.json` `selftest` longest-first, and split `typecheck.selftest.mjs` across two isolated fixture directories.
- Reduced redundant test fixture setup in `pack-provenance.selftest.mjs`, `pack-lock-write.selftest.mjs`, `relocated-build-smoke.mjs`, and `services/mcp/src/pack-tools.selftest.ts`.
- Parallelized `17-task-drafts.spec.mjs` across viewports, updated E2E LPT spec ordering in `apps/control-plane/e2e/run.mjs`, and waited for hydration after full-page GET navigation in `18-dashboard-controls.spec.mjs`.
