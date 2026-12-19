---
type: Fixed
summary: Recognize an exited updater during recovery
---

## What changed

Recovery checks that the recorded updater still exists when a process
snapshot lists it. The Windows self-tests establish supervisor readiness
and preserve diagnostics for upgrade phase failures.
