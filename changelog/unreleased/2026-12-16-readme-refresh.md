---
type: Changed
summary: "The README is a landing page — banner, dashboard screenshots, install, update and workflow diagrams, live status badges."
---

## What changed
README only, no code. The README now opens with a light and dark banner, the Today screenshot
(sample data), a nav row and live badges (CI, release build, latest release, the npm installer,
Node, release platforms, license). A card grid lists what the core does; GitHub alerts carry the
Node requirement, the PATH tip and the rollback warning; folds hold the source install, the offline
`--from` install, verifying a release by hand and troubleshooting. The install, update and
workflow diagrams are PNGs built from HTML sources in `docs/assets/src/` (`render.mjs` rebuilds
them; the fonts there are under the SIL Open Font License).
