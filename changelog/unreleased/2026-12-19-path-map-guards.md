---
type: Changed
summary: "A pull request that edits the CI path map, its loader, the selector or the workflow now always runs every self-test group, and the map is linted for dead, shadowed and unused entries."
---

## What changed
- `ops/scripts/lib/path-map.mjs` has a hard-coded `SELF_PROTECTED` list (`.github/**`, the selector, summary, local runner and review-tier scripts, the path-map and CI-command libraries, the council scripts). A change to any of them selects every group, whatever the map says, so a map cannot narrow the run that judges it. `ci-select.mjs` prints which paths did it.
- An unmapped path selects every group of the map; the selector no longer reads that from the compiled `default`.
- `ops/scripts/lib/path-map-lint.mjs` finds a pattern that matches no tracked file, a pattern whose files all belong to an earlier pattern (a wider rule placed first), and a group no rule selects. `path-map.selftest.mjs` runs it over the tracked files.
- The loader also refuses a symlinked (or junctioned) `.github` folder, not only a symlinked map file, and its error messages no longer depend on a catch that rethrows.

No migration is needed. Selection is unchanged for every tracked file and for the 235 historical runs.
