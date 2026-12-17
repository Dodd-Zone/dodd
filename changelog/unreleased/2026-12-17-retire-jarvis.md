---
type: Removed
summary: "Dodd stops recognizing Jarvis settings and filenames — JARVIS_HOME and other JARVIS_* aliases, jarvis.config.yaml, .jarvis/ and jarvis.module.yaml no longer configure the runtime."
---

## What changed

This applies to command-line tools, dashboard launchers, scheduler, MCP, hooks and pack adapters. A stale setting cannot enable remote writes or the MCP bridge. Job scripts should read `DODD_WORKSPACE_ROOT`, `DODD_JOB_NAME` and the other `DODD_*` names. Bridge credentials under either prefix are still stripped from unrelated children.

Discovery uses only `dodd.config.yaml`, `.dodd/` and `dodd.module.yaml`. A module with only the old manifest is skipped. `ops/scripts/migrate-dodd-rename.mjs`, the rename tool for workspaces from before 0.2.0, is removed.

## Upgrade steps

- **Before:** A workspace that still uses the old names must be renamed by hand with its dashboard stopped: `jarvis.config.yaml` to `dodd.config.yaml`, `.jarvis/` to `.dodd/`, `jarvis.module.yaml` to `dodd.module.yaml`, and any `JARVIS_*` setting to its `DODD_*` name.
- **Verify:** Run `node <core>/ops/scripts/doctor.mjs --ws <workspace> --quick`.
