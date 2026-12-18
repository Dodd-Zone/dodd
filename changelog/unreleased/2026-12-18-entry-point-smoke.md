---
type: Added
summary: "node ops/scripts/entry-smoke.mjs runs every CLI, hook and MCP entry point a change can reach, for real, in a temporary workspace, and fails on a crash, a silent exit, a missing import or a registry action without a backend."
---

## What changed
- `ops/scripts/entry-smoke.mjs` maps the changed files to the entry points that import them (a static import graph) and runs each one's spec from `ops/scripts/lib/entry-smoke-specs.mjs`: `doctor` (quick and full), one `dodd <action> --plan` per action, `state-*`, `packs`, `move-*`, `leak-scan`, the hooks and the MCP server (`initialize`, `tools/list`). Entry points that are not smoked name why in `SKIPPED`.
- `entry-smoke.selftest.mjs` runs in CI: every entry point has a spec or a reason, the file-to-entry mapping, the checks against a command that crashes, prints nothing or loses an import, and every spec against the checkout.
- Documented in `docs/maintenance.md`, "Entry-point smoke".
