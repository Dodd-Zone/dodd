---
type: Added
summary: "System > Jobs also lists what Claude Code, Codex and T3 Code on this computer run on a schedule of their own."
---

## What changed
- **Three groups at the end of the list:** "Scheduled in Claude Code", "Scheduled in Codex" and "Scheduled in T3 Code", with the name, when it runs, the next run and where it is edited. A tool without a schedule has no group.
- **Dodd only shows them.** They have no switch and no Run now, and nothing is written to the tools.
- **A tool that can't be read** says so in its own group, with the reason and Retry, beside the schedules that could be read. The numbers then have a "+", or are "–" where nothing could be read.
- **A click opens one** beside the list: the first line of its prompt, when it runs, and where to change it. The address is `?job=<tool>:<id>`, and `GET /api/jobs/record?id=<tool>:<id>` answers the same.
- **Search and filters** take them as the other jobs. The filter Source has Claude Code, Codex and T3 Code.
- A shared workspace shows none, because they would be those of the server.
- In @dodd/ui the header of a group can say that there may be more (`atLeast`: "2+").

## Upgrade steps
None.
