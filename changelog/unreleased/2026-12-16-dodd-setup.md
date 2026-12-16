---
type: Added
summary: "`dodd setup` creates the org folder and a ready workspace, offers packs and the harness sync, and starts the dashboard."
---

## What changed
- New `setup` action (`node ops/scripts/dodd.mjs setup`, backed by `ops/scripts/setup.mjs`). It checks Node 24+ and the platform, uses the org folder (`--org`, else the folder holding `dodd-core`, else `~/dodd`; it asks before using a folder that is not a Dodd org), links `<org>/dodd-core` to a clone that lives elsewhere, and creates the workspace `<org>/dodd` from `templates/workspace/` with the core path and your name filled in, a `.gitignore` and an optional `git init`.
- The `start` and `open` launchers are copied unchanged, so they pass the launch-strategy template check.
- A re-run adds only missing files and never overwrites an existing one.
- Packs from the catalog install the existing git way (`dodd packs install`) when the core is in the versions layout; setup adds each pack's `moduleRoots` line and its `CLAUDE.fragment.md` import.
- For each harness it finds, setup previews `claude-sync`, `codex-sync` or `agy-sync` with `--dry-run` and applies the changes only after a yes. With `--yes`, it changes harness config only for the harnesses that `--sync` names.
- Setup records the org in `~/.dodd/installs.json`, which the npm CLI `@dodd-zone/dodd` reads, then starts the dashboard with `dodd open`. Under `DODD_NO_BROWSER=1` it only prints the URL.
- `--yes` runs setup without questions. This gives a git clone the `init` step it lacked.
