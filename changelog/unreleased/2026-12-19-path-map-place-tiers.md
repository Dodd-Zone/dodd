---
type: Changed
summary: "The review tier's place rules (which paths are T1, T2 or T3) now live in .github/path-map.json; review-tier.mjs keeps only the invariants, which can only raise a tier."
---

## What changed
- `.github/path-map.json` has a `tiers` list: the place rules that were hard-coded in `review-tier.mjs` (`T1_FIRST`, `T1_RULES`, instructions, tests, fixtures, docs, CSS). First match wins; a path no rule names is T2. The CI group rules no longer carry a `tier`, which nothing read.
- The loader refuses an unknown or missing tier, an empty `tiers` list, an unknown class or key, a duplicate id, a key repeated in the map text and a malformed glob. `review-tier.mjs` refuses `--cwd` on another repository that has a map of its own. Globs gain `{a,b}` alternatives (`{,**/}package.json` is a file at any depth) and a tier rule may carry `except`. `path-map-lint.mjs` also reports a tier rule that a wider one shadows.
- `review-tier.mjs` reads the map through the loader. A map that cannot be read or is invalid is exit 2. The invariants stay in code and cannot be lowered by the map: code is never T3, an instruction file is at least T2, CSS and SVG are read whole, the T1 path tokens apply (also to a code file a map calls T3), every `SELF_PROTECTED` path (the map, its loader, the classifier, the selector, `.github/**`, the council scripts) is T1, and a mode, symlink or submodule change is T1.
- `review-tier.selftest.mjs` pins the new classifier to the old one (a frozen copy in `fixtures/`) on every tracked path and every path of the historical runs, and checks each invariant against hostile maps. `fixtures/path-map-p004-run.mjs` is the read-only run over the merged pull requests; its report is `fixtures/path-map-p004-report.md`.

No migration is needed. The tier is unchanged for every tracked file except the self-protected paths, which are now T1 (tracked ones that were lighter: the council and selector scripts, `.github/path-map.json`, the issue and pull request templates). Case variants of a T3 pattern (`README.MD`) are now T2: the map is case-sensitive, and it can only be stricter than before.
