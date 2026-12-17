---
type: Added
summary: "ops/scripts/review-tier.mjs classifies a diff or pull request into a review tier (T1, T2 or T3) from its changed paths: code is never T3, an unknown path is T2, and any read error exits 2."
---

## What changed
- New `ops/scripts/review-tier.mjs` (`--base <ref> --head <ref>`, or `--pr <n> --repo <owner/name>` through read-only `gh api` GETs) prints `{ tier, reasons[], files[] }`. T3 is only documentation, changelog fragments, test-only files and pure visual CSS; T1 covers CI, manifests and lockfiles, migrations, hooks, services, the dashboard API, stores, activation and any path naming a write, permission, secret, process, upgrade or release concern; everything else is T2.
- `--floor T2` (or `DODD_REVIEW_TIER_FLOOR=T2`) lifts every result to at least T2, which is the rollback.
- `review-tier.selftest.mjs` runs in the `checks` job. Nothing calls the classifier yet.
- `docs/shipping.md` describes the rules.
