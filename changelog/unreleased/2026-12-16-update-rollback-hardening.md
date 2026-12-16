---
type: Fixed
summary: "Updates and rollbacks of release-artifact installs no longer race dodd setup, roll back to a changed folder, or trip over Windows locking the new folder."
---

## What changed
- **One installer or switch at a time.** An update's switch (commit, `--phase rollback`, `--recover`), `versions.mjs rollback --yes` and `gc --yes`, the GC after an update and `dodd packs add`/`install` now hold `versions/.install.lock`, the file the bootstrap CLI's `dodd setup` holds for its whole run (same `locks.mjs` protocol, `{ pid, startedAt, by }`, stale once that process is gone; the core's own records also see through a reused pid). Whichever comes second is refused (`busy`) and changes nothing; a refused commit is abandoned, so the running release stays. A commit also stops (`selection-moved`) when a setup moved the core link or `state.json` after the update was prepared.
- **Rollback checks the folder it goes to.** Before switching to a release-artifact folder, `versions.mjs rollback` (and `dodd rollback`) verifies it against its receipt, the recorded tarball and manifest digests and the manifest, excusing what a running core writes, as reuse does. A changed folder is refused; `--reextract --yes` replaces it from `versions/cache/` first (the changed folder is put back if that fails), and the refusal names `fetch-release.mjs` when the release is not cached.
- **Windows locking the new folder.** The commit rename of an artifact install is retried on EPERM, EBUSY and EACCES (`locks.mjs` now exports `retrying`).
- **Leftovers.** Temporary `.<name>@<version>.extract-*` folders of any release are removed at the next install (best effort: one still in use is skipped), a stray file of that name no longer blocks it, and `versions.mjs gc` lists and removes them.
- **Revisions without git.** `folderRevision` never asks git about a folder without `.git` (git answered for a repository around it); Dodd status reads an artifact core's revision from its manifest and runs no git there, so a later successful CLI run can supersede an old failed update. A folder with only one of the receipt and the manifest is refused instead of being treated as a failed git prepare.
- **Messages.** `upgrade.mjs` tells an artifact core outside the versions layout to reinstall with the bootstrap CLI instead of `versions.mjs adopt`; `--check` on an artifact target says the core's upgrade notes come after the download (`core.notes: "after-download"` in the JSON plan); the rollback refusal names the port it checked; `rollback --ws` refuses a folder that is no workspace and accepts one with only `dodd.config.yaml`.

## Upgrade steps
- **Verify:** `node ops/scripts/versions.mjs gc` lists any `.extract-*` leftovers (left by interrupted installs) as removable.
