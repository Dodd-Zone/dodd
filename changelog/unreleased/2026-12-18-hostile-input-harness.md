---
type: Fixed
summary: "move-content no longer follows a junction or symlink inside content/ out of the workspace, and a new hostile-input harness (node ops/scripts/hostile-harness.mjs) exercises the path and configuration commands with awkward names, junctions and secret-shaped values."
---

## What changed
- `move-content` (and any migration that uses `planContentMove`) refuses a move whose source folder or destination parent resolves outside `content/` through a link or junction. Before, `missions/<link>/file=missions/x/file` renamed a file that lived outside the workspace.
- `ops/scripts/hostile-harness.mjs` runs eight cases (a core reached through a junction, workspaces under awkward and very long paths, secrets in the environment and files, a confined `move-content`, literal handling of `$&` in names, `state-backup` over a junction, `dodd setup` under awkward org names, `move-workspace` to an awkward path). `ops/scripts/lib/hostile-fixtures.mjs` holds the fixtures. `hostile-harness.selftest.mjs` runs in CI.
- Documented in `docs/maintenance.md`, "Hostile-input harness".
