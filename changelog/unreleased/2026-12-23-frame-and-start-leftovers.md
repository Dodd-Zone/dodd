---
type: Fixed
summary: "`dodd start` now names a command that really builds a missing or old dashboard, and the dashboard leaves responses that show no counters untouched."
---

## What changed

- A start refused for a missing or old build suggested `dodd update`, which builds nothing when no newer
  version exists. It now prints the command: the launch adapter's build script, or without one the
  adapter's own check, which says how to build.
- A check that was ended by a signal is no longer reported as one that ran out of time.
- The file that lets `dodd start` skip the separate check is read again after its pin was compared.
- The hook that sends a page's frame before the counters follows only pages that ask for them. Scripts,
  pictures and event streams leave the server byte for byte as before, and a closed response is no longer
  kept in memory by background work its request started. If its 10 s guard ever fires, the log says so.
