---
type: Fixed
summary: "Safer scratch cleanup on mounted volumes — The sweep leaves volume metadata and incompletely inspected folders alone, reports why and continues with readable folders."
---

## What changed

Run `node ops/scripts/scratch-sweep.mjs --dry-run` to check the reasons for keeping folders.
Staging preserves ordinary workspace folders and reports skipped metadata on mounted roots.
Workspace relocation checks transcript access and session-folder collisions before moving folders. Module, job and
plugin discovery ignore reserved names at their configured roots.
