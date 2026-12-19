---
type: Changed
summary: "`ci-local --changed` now selects checks with the path map of the base, not the working tree's, and also runs the changelog check and the PR text scan; a lint keeps `ci.yml` and the path map in agreement (`ci-summary` must run with exactly `if: always()`, and a gated job's `if:` must be in the canonical form)."
---

## What changed
- `ops/scripts/lib/workflow-lint.mjs`, run by `path-map.selftest.mjs` on the real `ci.yml`, fails when a job is neither gated by a path-map group nor listed in the map's `always`, when a job is missing from `ci-summary.needs` (or `ci-summary` names a job that does not exist, or lacks `if: always()`), when an `always` job is gated on groups, when a gate names a group the map does not declare, or when a declared group has no gate. `macos` joins `always` in `.github/path-map.json`: its own condition gates it, never a group.
- `ci-local.mjs --changed` reads `.github/path-map.json` as committed at `--base` (`git ls-tree` and `git show`), so a change that edits the map cannot narrow its own local run; a base without a map selects every group, a base whose map is a symlink or not JSON fails, and the self-protected paths select every group as in CI. A step gated on a group the base's map does not declare is run, never skipped.
- `--base` is resolved explicitly: a remote-tracking name (`origin/stage`) resolves only as `refs/remotes/...`, a tag is never a base, a base equal to HEAD or already containing HEAD is refused, the resolved commit is printed, and the changed paths are taken from the merge base (the map is read at the base tip), as for a pull request.
- `ci-select` and `ci-local` also treat the lint modules, their selftest, `ci-select.selftest.mjs`, the history fixture and `lib/release-flow.mjs`, `lib/gh.mjs` and `lib/pnpm.mjs` as self-protected paths.
- With `--changed`, after the steps and also when no group is selected, it runs `changelog-check.mjs --base <ref>` (committed changes only, like the PR job) and, with `--pr-text <file>`, the leak scan of that text as `pr-text.yml` does. Without `--pr-text` the summary says the PR text scan was not run.

No migration is needed. `ci-local` without `--changed` is unchanged.
