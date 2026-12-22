---
type: Changed
summary: "Dashboard lint gates: new code cannot add raw colors, raw controls or legacy classes."
---

## What changed
- Stylelint and ESLint join the dashboard's development dependencies, with bans only and no recommended rule sets.
- Today's violations are counted in suppression files under `apps/control-plane/gates/`; the counts may only go down.
- The gates run inside `pnpm --filter @dodd/control-plane selftest`. `gates` and `gates:prune` are new package scripts. Nothing visible changes.
