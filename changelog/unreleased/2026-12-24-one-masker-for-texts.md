---
type: Security
summary: "The masking of secrets in texts covers more spellings, and every page, report and log uses the same masker"
---

## What changed
- One masker (`@dodd/core-lib/mask-secrets`) now hides secrets in the session pages, the session search, outcomes, session checkpoints and facts, the service logs, the log of a background start and the review queue's run record. Before, several of them had a masker of their own, and each knew other spellings.
- It hides more: when it is unsure, it hides. The rest of a line behind a name such as `password:` or `Authorization:` is hidden, and so is a long run of letters and digits. Ordinary sentences, paths, task ids and commit ids named as such stay readable; the session pages hid some of these before. Only the secret changes: all around it stays as it was written.
- The session pages now mask the conversation too, not only the tool calls, for Claude Code, Codex and Antigravity alike. They mask a text before they shorten it or join its lines. A very long text no longer stops the masking or holds the page.
- The search index of past sessions is built again once, because its texts are masked in the new way.

## Upgrade steps
- **Automatic:** the session search index is rebuilt the first time the sessions are read after the upgrade; it takes longer that one time.
