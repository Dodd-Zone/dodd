---
type: Fixed
summary: "On Linux, Dodd recognises its own dashboard, and needs no lsof"
---

## What changed

- On Ubuntu 24.04, `dodd open` and the end of `dodd setup` said that the dashboard's ownership is unverified and ended with 2, although the page worked. `dodd stop` could say that it stopped a dashboard that still ran. The `lsof` there skips Next's server, because Linux cuts its name off after an open bracket. Dodd now reads the listener from `/proc`.
- `dodd start`, `stop`, `open` and `update` no longer need `lsof` on Linux.
