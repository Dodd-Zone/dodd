---
type: Fixed
summary: "For maintainers: when a release stops and \"publish without Mac\" is left out because of another run, the advice says so and when to ask again."
---

## What changed

- `release.mjs --finish` leaves `publish without Mac` out while only the Macs are waited for but another run still goes that may publish without them. It now says that this is why, and to run the command again when that run has ended.

## Upgrade steps

None.
