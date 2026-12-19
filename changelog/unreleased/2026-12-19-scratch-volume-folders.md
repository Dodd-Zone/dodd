---
type: Fixed
summary: "Safer scratch cleanup on mounted volumes — The sweep leaves volume metadata and incompletely inspected folders alone, reports why and continues with readable folders."
---

## What changed

Run `node ops/scripts/scratch-sweep.mjs --dry-run` to check the reasons for keeping folders.
Staging and transcript discovery also skip volume metadata. Module and job discovery
probe definition paths directly so an unrelated protected directory cannot stop discovery.
