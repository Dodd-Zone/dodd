---
type: Changed
summary: "The dashboard's self-tests are found by name — a new page brings its self-test as a file, and CI fails on one that no job runs."
---

## What changed
`pnpm --filter @dodd/control-plane selftest` runs every `*.selftest.{ts,tsx,mjs}` in `scripts/` and `e2e/fixtures/` of the
dashboard (`scripts/run-by-name.mjs`). A test that needs `--conditions=react-server` says so on its first line:
`// @selftest react-server`. Only for work on Dodd itself: an install notices nothing.
