---
type: Changed
summary: "For people who work on Dodd: the checks of a pull request finish sooner; the browser tests run on GitHub in four parts."
---

## What changed

- `apps/control-plane/e2e/run.mjs --shard 2/4` runs one part of the browser specs, filled by their known durations; `--list` prints the files a call would run.
- `dashboard-e2e` is a matrix of four parts; the dashboard's script self-tests are a job of their own, `checks-dashboard-scripts`.
- `ci-summary` is red when a part or one of the two dashboard jobs is missing, skipped or failed although the change calls for it.
