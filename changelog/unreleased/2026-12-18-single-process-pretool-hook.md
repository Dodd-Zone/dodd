---
type: Changed
summary: "Single-process PreToolUse hook for Bash and PowerShell — runs lesson matching and the git guard in one Node process"
---

## What changed
- Folded the git guard (`plugins/dodd/hooks/git-guard.mjs`) into `lessons-hook.mjs tool` via direct ESM import and removed the duplicate `^(Bash|PowerShell)$` PreToolUse registration from `plugins/dodd/hooks/hooks.json`, cutting Bash and PowerShell PreToolUse hooks from 2 Node processes to 1.
- Preserved independent controls (`DODD_LESSONS_TOOL=0`, `DODD_LESSONS=0`, `DODD_GIT_GUARD=0`, `DODD_OUTWARD_GUARD=0`), fault isolation between lessons and the git guard, standalone `git-guard.mjs` execution, and output combination rules (deny wins over ask, equal decisions keep both reasons, and matched lesson context is still injected unless the guard denies, which skips lessons).
- Deferred loading `@dodd/activation` to `session-start` and `leak-rules.mjs` to commands with outward text, and switched `codex-hook.mjs` and `agy-hook.mjs` from spawning `lessons-hook.mjs` to calling its exported `runLessons` helper in-process.
- A guard deny skips lessons. The throttled stage `git ls-remote` checks share a 2.5 s budget per call, capped by Codex's remaining time. If importing the lessons hook throws, Claude Code's launcher calls the standalone git guard and Codex keeps its own guard active. If the standalone guard cannot load its leak scanner, it asks before allowing an outward-text command.
- Updated `ops/parity/capabilities.json`, `docs/lessons.md`, and `plugins/dodd/.claude-plugin/plugin.json` (`0.17.1`).

## Upgrade steps
- **After:** Restart open Claude Code sessions after updating the `dodd` plugin (`0.17.1`) so the refreshed `hooks.json` takes effect.
- **Keep the plugin and the core in step:** the single registration relies on the core's `lessons-hook.mjs` running the guard. After rolling the core back to a release older than this one, reinstall or refresh the `dodd` plugin too (an older core under the new plugin cache has no git guard).
- **Verify:** Run `node plugins/dodd/hooks/installed-claude.selftest.mjs` and `node plugins/dodd/hooks/git-guard.selftest.mjs`.
