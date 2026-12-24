---
type: Changed
summary: "For people who work on Dodd: the checks of a pull request finish sooner; on GitHub the browser tests run in six parts and the dashboard's self-tests in two halves."
---

## What changed

- `apps/control-plane/e2e/run.mjs --shard 2/6` runs one part of the browser specs, filled by their known durations; `--list` prints the files a call would run.
- The browser tests run as six jobs, `dashboard-e2e-1` to `-6`, and `dashboard-e2e` is green when all six are.
- The dashboard's self-tests run in two jobs (`run-by-name.mjs --shard`), and its script self-tests in a job of their own, `checks-dashboard-scripts`.
- `ci-summary` is red when a part, `dashboard-e2e` or one of the dashboard's jobs is missing, skipped or failed although the change calls for it.
