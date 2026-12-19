---
type: Changed
summary: "The CI path map is now a data file, `.github/path-map.json`, read by a new loader — which self-tests a pull request runs does not change."
---

## What changed
- `.github/path-map.json` holds the rules that `ops/scripts/lib/ci-paths.mjs` used to hold in code: the CI groups, the always-run jobs, the path rules (first match wins) and the default (every group). Each rule also carries a review tier; nothing reads the tiers yet.
- `ops/scripts/lib/path-map.mjs` loads and validates the file. It refuses an unknown schema, an unknown key, an unknown group, a default that does not select every group, and a map that is a symlink or not a regular file; it never treats a missing file as an empty map.
- `ops/scripts/lib/ci-paths.mjs` is now an adapter over the map. It keeps `CI_GROUPS`, `ruleFor`, `selectGroups` and `globRegex`; the `PATH_MAP` array export is gone, because the map is the file. `ci-select.mjs` and `ci-local.mjs` are unchanged.
- `ops/scripts/path-map.selftest.mjs` proves the selection is identical to the old hand-written map for every tracked file and for the file lists of 235 historical CI runs (`ops/scripts/fixtures/path-map-history.json`, path lists only).
