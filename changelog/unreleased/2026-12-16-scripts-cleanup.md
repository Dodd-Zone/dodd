---
type: Fixed
summary: "Self-test runners: Ctrl-C exits 130, failed scripts are named, and the stock launch port test no longer flakes"
---

## What changed
- `ops/scripts/ci-parallel-selftests.mjs` exits 130 when stopped with Ctrl-C (143 on SIGTERM) instead of 1; a failed suite still exits 1.
- `ops/scripts/run-scripts.mjs` names the failed scripts in its final summary line.
- `stock-launch-port.selftest.mjs` picks its fixture ports outside the OS dynamic port range. A port taken with `listen(0)` and released could be handed to the supervisor's control server before the dashboard bound it, which refused the web role (`port-in-use`) and failed the test once in CI.
- `stop-running.selftest.mjs` covers a workspace with recorded pack services but no `dodd.config.yaml`: the services are still stopped.
