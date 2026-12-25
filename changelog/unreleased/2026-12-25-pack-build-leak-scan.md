---
type: Fixed
summary: "The pack builder accepts a pack that runs its leak scan as a workflow of its own"
---

## What changed

- `build-pack-artifact.mjs` takes `.github/workflows/leak-scan.yml` as a known file of a pack. Any other new workflow is still refused.
