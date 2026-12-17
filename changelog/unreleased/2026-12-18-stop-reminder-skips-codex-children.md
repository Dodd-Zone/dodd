---
type: Fixed
summary: "A delegated child no longer ends its run with the Dodd session-log reminder on Codex or Antigravity: the Stop hook skips it for a Codex rollout whose session_meta says thread_source is subagent, and for a T3 delegated-task thread on Antigravity, so the child's last message stays its result."
---

## What changed
- `plugins/dodd/hooks/t3-delegation.mjs` adds `delegatedCodexSession` and `delegatedSession`; `lessons-hook.mjs` Stop uses `delegatedSession`, so the Claude Code check (T3 assignment header) is unchanged and Codex (`DODD_HARNESS=codex`, set by `codex-hook.mjs`) now has its own.
- Codex marks a spawned child `thread_source: "subagent"` in the first row of its rollout (T3 delegated tasks and Codex-native sub-agents). A T3 header later in an owner thread (a child reporting back) leaves `thread_source` `user`, so an owner thread keeps the reminder.
- Antigravity leaves no transcript marker, so a `T3CODE_THREAD_ID` that starts with `thread:delegated-task:` skips the reminder there; owner threads do not match.
- The opt-in self-check (`DODD_LESSONS_SELFCHECK=1`) and the verify handler still run in a child, as before.
- `codex-hook.selftest.mjs` covers a child, an owner thread, a child's report inside an owner thread, a rollout with no `session_meta`, and `DODD_LESSONS_STOP=0`.
