---
type: Added
summary: "A release artifact starts without pnpm install, with next start on its shipped build; doctor checks it against its manifest."
---

## What changed
- `start-dashboard.mjs`: a core folder with `dodd-release.json` at its root (a release artifact from `build-artifact.mjs`) skips `pnpm install`, still runs `ensure-native`, and serves its shipped `.next` with `next start` (supervised and direct start, every port). Source checkouts are unchanged. `dodd start` and `dodd open` no longer require pnpm for such a core.
- `GET /api/health` carries `dist`: `"artifact"` or `"source"`.
- Doctor's Core section, for a release artifact, checks every file and link against the manifest (`release artifact`, `platform`, `integrity`, `native modules` rows) instead of branch, uncommitted changes and commits behind `origin/main`; git and pnpm are only `info` when missing there.
- `core-only-smoke.mjs --core <artifact>` runs a built artifact end to end: its own `start-dashboard.mjs`, `/api/health`, every page, then its doctor.
- Before the artifact path the launcher checks the manifest, the platform and that `.next/BUILD_ID` is the release's, and refuses otherwise. Only better-sqlite3's binary may differ (ensure-native, another Node ABI); any other changed native binary fails doctor's integrity row. A `dodd-release.json` in a git checkout is ignored with a warning (and git-ignored). `dodd update`, `upgrade.mjs` and `move-workspace.mjs --install` refuse an artifact core for now.
- Fixed: a full `doctor.mjs` run (without `--quick`) crashed with "capturePnpm is not defined" at the job definitions check. It now runs the job-config validator with Node directly (no pnpm needed), and `doctor-install.selftest.mjs` runs the full path.
- An artifact core on a mapped (`subst`) drive or behind a link starts: the launcher compares real paths on both sides.
- Nothing installs from artifacts yet; a git checkout stays the supported install.
