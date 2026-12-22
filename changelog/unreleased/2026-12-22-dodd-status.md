---
type: Added
summary: "`dodd status`: each running component with its pid, port, uptime and health — `--json` for scripts, exit 0 when Dodd runs and 3 when it does not."
---

## What changed
- `dodd status` reports only what answers now: the dashboard's health report, the supervisor's control port and process identities. A record left by a dead process never reads as running.
- It works for foreground and background starts and for every launch strategy. A launch adapter may add an optional `status` verb for its own parts (docs/configuration.md); without one the answer is shorter.
