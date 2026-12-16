---
type: Added
summary: "dodd update and dodd rollback work for a core installed from a release artifact, and a git core can move to release artifacts at its next release."
---

## What changed
- `upgrade.mjs` no longer refuses an artifact core. It lists GitHub Releases that carry this
  platform's artifact (the newest one above the installed version checked to be on main), and
  prepare installs the new release as a verified artifact folder: fetch and verify into
  `versions/cache/`, extract into a temporary sibling, the manifest's links, `ensure-native`
  (its repair recorded in the receipt), every file checked against the pinned manifest digest,
  the receipt, then the rename into place as the commit point. No `pnpm install`, no build.
- `--dist artifact` moves a git core of the versions layout to release artifacts at its next
  release; the git folder stays as previous, and `versions.mjs rollback` goes back to it.
  `--from <folder>` is a folder of downloaded release files for the artifact source.
- `versions/state.json` records each repo's `kind` (`git` or `artifact`); `versions.mjs status`
  shows it. A rollback to a release folder GC removed extracts it again from the cache, only when
  the cached files hash again to the digest the update recorded; GC keeps the cached artifacts of
  the current and previous releases.
- `dodd update` runs on an artifact core (no pnpm or git needed) and passes `--from <folder>` on;
  the new `dodd rollback` action is `versions.mjs rollback` for the workspace (a preview unless `--yes`).
- The release-check job and the dashboard's newer-release line read the same artifact source.
- `update-acceptance.mjs --artifacts` rehearses git to artifact, rollback across kinds,
  artifact to artifact, rollback, a crash at each step with its recovery, and a tampered cache.
