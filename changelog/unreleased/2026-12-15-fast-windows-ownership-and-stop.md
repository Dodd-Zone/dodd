---
type: Changed
summary: "Speed up Windows dashboard port inspection and stop paths using netstat -ano and direct Node dispatch"
---

## What changed
- `ops/scripts/lib/dashboard-ownership.mjs`: replaces `powershell.exe Get-NetTCPConnection` with locale-independent `netstat.exe -ano` (with PowerShell fallback), limits `Get-CimInstance Win32_Process` to needed properties, and short-circuits `inspectDashboardOwner()` when no valid owner receipt or listener exists.
- `apps/control-plane/stop-running.mjs`: eliminates redundant `listenerPids` checks after a port is freed, polls at 100 ms intervals, and skips spawning `service-supervisor` or `pack-services` when no supervisor state or pack config exists.
- `ops/scripts/dodd.mjs`, `ops/scripts/update.mjs`, `ops/scripts/upgrade.mjs`: invoke `stop-running.mjs` directly via Node on Windows when present (falling back to `stop-running.ps1`), replace `Get-NetTCPConnection` in holder scans with fast `netstat -ano` checks, and narrow WMI `Win32_Process` property projections.
- Launcher and transaction self-tests (`stop-running`, `launcher-ownership`, `stock-launch-port`, `upgrade-txn`): cache process snapshots during cleanup and run independent fixture sections concurrently.
