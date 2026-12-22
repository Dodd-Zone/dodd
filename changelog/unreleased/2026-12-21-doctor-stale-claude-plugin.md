---
type: Added
summary: "Doctor spots an outdated dodd plugin — It warns when Claude Code's copy differs from the core's, and shows the update command."
---

## What changed
- `doctor.mjs` compares the `dodd@dodd` copy in Claude Code's `installed_plugins.json` (from `CLAUDE_CONFIG_DIR`, else `~/.claude`) with `plugins/dodd/.claude-plugin/plugin.json`. A different version (older or newer), or the same version with different hooks (`hooks/` and `run-hook.mjs`), is a warning named `dodd plugin version` that gives `claude plugin update dodd@dodd --scope <scope>` (with a non-default `CLAUDE_CONFIG_DIR` named after it, so the command works in any shell).
- Read-only. A missing registry, a missing installed copy or an unreadable version is skipped, never a failure.
- Why: Claude Code runs the cached copy, so a core upgrade did not take effect in sessions until the plugin was updated by hand.

## Upgrade steps
- **Optional:** if doctor reports a stale plugin, run the command it prints and restart the Claude Code session.
- **Verify:** `node ops/scripts/doctor.mjs --ws <workspace> --quick` shows `dodd plugin version: ... hooks match this core`.
