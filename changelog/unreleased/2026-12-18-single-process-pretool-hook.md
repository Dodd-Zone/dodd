---
type: Changed
summary: "Single-process PreToolUse hook for Bash and PowerShell — runs lesson matching and the git guard in one Node process"
---

## What changed
- Folded the git guard (`plugins/dodd/hooks/git-guard.mjs`) into `lessons-hook.mjs tool` via direct ESM import and removed the duplicate `^(Bash|PowerShell)$` PreToolUse registration from `plugins/dodd/hooks/hooks.json`, cutting Bash and PowerShell PreToolUse hooks from 2 Node processes to 1.
- Preserved independent controls (`DODD_LESSONS_TOOL=0`, `DODD_LESSONS=0`, `DODD_GIT_GUARD=0`, `DODD_OUTWARD_GUARD=0`), fault isolation between lessons and the git guard, standalone `git-guard.mjs` execution, and output combination rules (deny wins over ask, equal decisions keep both reasons, and matched lesson context is still injected).
- Deferred loading `@dodd/activation` to `session-start` and `leak-rules.mjs` to commands with outward text, and switched `codex-hook.mjs` and `agy-hook.mjs` from spawning `lessons-hook.mjs` to calling its exported `runLessons` helper in-process.
- Updated `ops/parity/capabilities.json`, `docs/lessons.md`, and `plugins/dodd/.claude-plugin/plugin.json` (`0.17.1`).

## Upgrade steps
- **After:** Restart open Claude Code sessions after updating the `dodd` plugin (`0.17.1`) so the refreshed `hooks.json` takes effect.
- **Verify:** Run `node plugins/dodd/hooks/installed-claude.selftest.mjs` and `node plugins/dodd/hooks/git-guard.selftest.mjs`.
