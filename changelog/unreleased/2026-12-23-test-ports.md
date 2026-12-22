---
type: Fixed
summary: "Dodd's own self-tests no longer lose their port to a test that runs beside them."
---

## What changed
Nine self-tests asked the system for a free port, gave it back and started their server on it, so another program could take it in between. They now pick it from outside the range the system hands out, with one shared helper (`ops/scripts/lib/free-port.mjs`, taken from `stock-launch-port.selftest.mjs`). Tests only.
