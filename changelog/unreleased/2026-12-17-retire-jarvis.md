---
type: Removed
summary: "Dodd stops recognizing Jarvis settings and filenames — JARVIS_HOME and other JARVIS_* aliases, jarvis.config.yaml, .jarvis/ and jarvis.module.yaml no longer configure the runtime."
---

## What changed

This applies to command-line tools, dashboard launchers, scheduler, MCP, hooks and pack adapters. A stale setting cannot enable remote writes or the MCP bridge. Job scripts should read `DODD_WORKSPACE_ROOT`, `DODD_JOB_NAME` and the other `DODD_*` names. Bridge credentials under either prefix are still stripped from unrelated children.

Automatic discovery now uses only `dodd.config.yaml`, `.dodd/` and `dodd.module.yaml`. A module with only the old manifest is skipped. A current manifest wins when both exist. No files are converted, moved or deleted. Starting before migration can create separate Dodd state.

## Upgrade steps

- **Before:** If any workspace still uses the old filenames, stop its dashboard and sessions and back it up. Preview `node <core>/ops/scripts/migrate-dodd-rename.mjs --ws <workspace>`, adding `--user` only to include global Claude settings. Review the plan before repeating with `--apply`. Resolve any existing old and new copies first. Update external packs separately to provide `dodd.module.yaml`. For pre-0.60 workspaces, follow “Workspaces from before 0.60” in `docs/shipping.md`.
- **Before:** Replace any `JARVIS_*` inputs with the corresponding `DODD_*` names in launchers, shell settings, job scripts, pack integrations and harness registrations. Review opt-ins such as remote writes before enabling them. Set `DODD_HOME` to the workspace or pass `--ws <workspace>` where supported.
- **After:** Restart the dashboard and reopen Claude Code, Codex and Antigravity sessions after refreshing their Dodd integrations. A stdio MCP registration needs `DODD_HOME` or `--ws`.
- **Verify:** Run `node <core>/ops/scripts/doctor.mjs --ws <workspace> --quick` and check the workspace and MCP registration.
