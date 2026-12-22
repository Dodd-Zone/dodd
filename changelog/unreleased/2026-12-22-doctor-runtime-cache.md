---
type: Fixed
summary: "No false integrity alarm after running the dashboard — Doctor and the updater no longer report Next's route cache and the launcher's owner records as files missing from the release."
---

## What changed
After a normal dashboard run, the release-artifact integrity check listed `apps/control-plane/.next/server/route-cache/...` and `apps/control-plane/..next.dodd-owners/...` as "not in the release" and told the owner to reinstall. Both are written at runtime and are not build output, so they now count as runtime files, like `.next/cache` and `.next/trace` already did. Any other extra file (including elsewhere under `.next`), and any changed or missing release file, still fails.
