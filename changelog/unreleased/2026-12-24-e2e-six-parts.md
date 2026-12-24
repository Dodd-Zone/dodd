---
type: Changed
summary: "A run of the tests on GitHub is shorter: six browser parts and two halves of the dashboard's self-tests."
---

## What changed
`ci.yml` runs the browser suite in six parts and the dashboard's self-tests in two jobs (`run-by-name.mjs --shard`). `ci-summary` and `dashboard-e2e` keep their names; no setting on GitHub changes. No test is added, dropped or repeated.
