---
type: Fixed
summary: "The `dodd:admin` agent now finds Dodd's skills — it gets no new permission."
---

## What changed

- The agent's text sent it to the `dodd:*` skills, but it had no way to open them. It now reads the skill's file with the `Read` tool and follows it. Its tools are the same as before.
- Claude Code may ask you once to let it read that file, because it is outside your workspace.
- The text no longer offers skills that the agent can't carry out. It names them in its answer instead.

## Upgrade steps
- **After:** if you use Antigravity, run `dodd sync antigravity` once, so that its agent gets the new text.
