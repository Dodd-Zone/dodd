---
type: Fixed
summary: "The scheduled content commit skips unfinished files — It leaves files still being written and scratch folders for the next run."
---

## What changed
- `commit-content.mjs --machine` (the workspace automation pack's `content-commit` job) no longer commits files modified in the last 10 minutes, so an in-progress draft is committed once it settles instead of half done.
- It never commits new scratch under `content/`: untracked files in `_parts/` and `_tools/` folders and untracked `*.tmp` files. A file already tracked there (committed on purpose) commits as usual. A deletion, and a file named with `--paths`, are never held back.
- New `--quiet-minutes N` option and `COMMIT_CONTENT_QUIET_MINUTES` variable (`0` turns the wait off; an empty variable means the default). A modified time more than a minute in the future (a skewed clock, a bad archive date) does not count as recent, so such a file still commits. The run prints how many files it left, and `--dry-run` lists them.
- The pack needs no change: it already calls `--machine`.

## Upgrade steps
- **Automatic:** the next scheduled run applies the 10-minute wait.
- **Optional:** set `COMMIT_CONTENT_QUIET_MINUTES` in the job's environment to change it.
- **Verify:** `node ops/scripts/commit-content.mjs --machine --dry-run` lists the files it would leave under `waits`.
