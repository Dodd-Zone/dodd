---
type: Fixed
summary: "For people who work on Dodd: self-tests lose their port less often to a test that runs beside them."
---

## What changed
Sixteen self-tests asked the system for a free port and gave it back before they used it, so another program could take it in between. They now pick it from outside the range the system hands out, with one shared helper (`ops/scripts/lib/free-port.mjs`, taken from `stock-launch-port.selftest.mjs`). Tests only.
