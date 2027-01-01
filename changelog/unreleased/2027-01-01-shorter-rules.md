---
type: Changed
summary: "Dodd's own rules for agents are less than half as long, so each request of a session in the workspace costs at least 1,400 tokens less."
---

## What changed

- `CLAUDE.core.md` has 3,124 bytes (in 0.66.3: 7,558), and `.claude/rules/dodd-core.md` in your workspace holds the same text. It is what an agent needs in every session. What is needed only sometimes stands in the guides, in `.claude/rules/content.md` and in the skills.
- Dodd's rules no longer give general advice for investigations (check before you claim, name two or three possible causes, ask for little data first, put long text in a file). If you want it, write it into your `CLAUDE.md`.
- While the dashboard is off, an agent may start without the day's brief more often. With the dashboard running there was no difference in our trial. If the brief is missing, start the dashboard and ask for it.

## Upgrade steps

- **Automatic:** the update writes `.claude/rules/dodd-core.md`. A file that you edited, or that holds only its first line, stays as it is.
- **After:** if you use Codex or Antigravity, run `dodd sync codex` or `dodd sync antigravity` once.
