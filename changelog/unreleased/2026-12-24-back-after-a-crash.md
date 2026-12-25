---
type: Added
summary: "Dodd comes back after a crash — a background start is restarted up to three times, and dodd status says what really runs."
---

## What changed

- `dodd start --background`: when the launcher ends unexpectedly after its dashboard had answered,
  the background process ends what was left of it and starts it again after 2, 15 and 30 seconds.
  After the third restart it stays off. `dodd stop`, a stop in good order, an update, a restart and
  a rollback are not crashes. A foreground start is not restarted (docs/setup.md, "After a crash").
- `dodd status` shows restarts, why a background start stopped trying, and a background start whose
  process is gone. A launch adapter's status check that hangs or crashes no longer reads as
  "no report" with "Health: ok"; the adapter is asked about the port Dodd runs on; the check ends
  after 10 seconds on every system; a part whose process number another process has got is not
  shown as running.
- For launch adapters: a part with a `pid` needs `uptimeMs` to read as running
  (docs/configuration.md).

## Upgrade steps

- **After:** restart a Dodd that runs in the background (`dodd start --restart --background`) so that the new background process watches it.
