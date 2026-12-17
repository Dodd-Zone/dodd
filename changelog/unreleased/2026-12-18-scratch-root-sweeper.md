---
type: Added
summary: "One scratch root in the temp folder (dodd-scratch) that cleans up after a run, and a scratch-sweep job, off by default, for what a hard kill leaves behind."
---

## What changed
- `ops/scripts/lib/scratch.mjs`: `createScratch(label, { keep, keepUntil })` makes `<os temp>/dodd-scratch/<run-id>-<label>` with an owner marker (pid, parent pid, thread id when set, platform, created, `keep_until`) and removes it when the process ends: normal exit, an uncaught error, SIGINT, SIGTERM, SIGHUP, SIGBREAK. Removal retries busy files, clears read-only files, handles long Windows paths and never follows a symlink or junction. A `dodd-scratch` that is a link or belongs to another user is refused.
- `ops/scripts/scratch-sweep.mjs`: dry run by default, `--apply` removes. A folder with a valid owner marker goes when its owner is gone and it is older than 24 hours or past its `keep_until`; then the oldest such folders go until the root fits 20 GiB (`--cap-gib`), measured again before each removal, and never a folder younger than `--cap-min-age-hours` (default the age limit). A running owner and a future `keep_until` are never touched; a folder with no valid marker is removed only after 7 days without a change inside it and never for the cap, and "changed" is the newest of mtime, ctime and birthtime, so a copy with old modification times is new; links and files in the root are left alone.
- `ops/scripts/scratch.mjs new <label>` / `rm <folder>` / `root`: marked scratch folders for shell users and agents (`new` keeps the folder 24 hours by default; `rm` takes an absolute path only and refuses a folder whose owner is running, or whose `keep_until` is in the future and that another thread made, unless `--force`). Removal retries re-verify the parent folder before every attempt.
- The `scratch-sweep` job (module `updates`, daily 04:40 UTC) runs the sweeper. It ships **off**.
- `ops/scripts/scratch.selftest.mjs` runs in the scripts group.

## Upgrade steps
- **Optional:** run `node ops/scripts/scratch-sweep.mjs` for a dry run, then enable the job with `jobs.scratch-sweep.enabled: true` in `dodd.config.yaml`.
