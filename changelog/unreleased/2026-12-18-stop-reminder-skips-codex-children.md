---
type: Fixed
summary: "A delegated child no longer ends its run with the Dodd session-log reminder on Codex or Antigravity: the Stop hook skips it for a Codex rollout whose session_meta says thread_source is subagent, and for a T3 delegated-task thread on Antigravity, so the child's last message stays its result."
---

## What changed
- `plugins/dodd/hooks/t3-delegation.mjs` adds `delegatedCodexSession` and `delegatedSession`; `lessons-hook.mjs` Stop uses `delegatedSession`, so the Claude Code check (T3 assignment header) is unchanged and Codex (`DODD_HARNESS=codex`, set by `codex-hook.mjs`) now has its own.
- Codex marks a spawned child `thread_source: "subagent"` in the first row of its rollout (T3 delegated tasks and Codex-native sub-agents). Owner metadata (`thread_source: "user"`) keeps the reminder. When the source is unknown, the hook skips the reminder if `T3CODE_THREAD_ID` starts with `thread:delegated-task:`.
- Antigravity sets its own harness and uses the same T3 thread ID prefix to identify delegated children.
- The opt-in self-check (`DODD_LESSONS_SELFCHECK=1`) and the verify handler still run in a child, as before.
- The hook selftests cover Codex children, owner precedence, damaged rollout metadata with and without a delegated T3 thread ID, an inherited harness on Antigravity, and `DODD_LESSONS_STOP=0`.
