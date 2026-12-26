---
type: Security
summary: "The leak scan and the git guard also stop Anthropic, OpenAI, GitLab, Google, npm, Stripe and Telegram keys, as the check of session logs does."
---

## What changed
- **One list:** the leak scan (`leak-scan.mjs`, the text of `gh` calls and commit messages, content commits, notices) and the check of session logs now read the same key shapes, `SCAN_RULES` in `packages/core-lib/src/token-shapes.mjs`.
- **Fewer false alarms in session logs:** a word that only starts like a key, such as `sk-loading-spinner-for-the-page`, `pk_test_customers` or a time followed by a commit id, no longer stops a log.

## Upgrade steps
- **After:** start a new Claude Code, Codex or Antigravity session, so that it uses the updated guard.
