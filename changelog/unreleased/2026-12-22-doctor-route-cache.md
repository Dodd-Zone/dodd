---
type: Security
summary: "Doctor checks the dashboard's route cache — an entry passes only as a copy of a file the release ships"
---

## What changed
- **Doctor:** the `integrity` row of a release artifact accepts a file in `.next/server/route-cache/` only when it is a copy of the prerendered file in `.next/server/app/`: the same bytes for a `.body`, the same status and headers for a `.meta` (the time Next adds does not count). Any other file there is reported as not in the release. An install that has only served pages still passes.
- **Updates and rollbacks** use the same rule before they reuse an installed release folder.
- **Release artifacts** leave out `.next/server/route-cache/`, as they do `.next/cache/` and `.next/trace`.
