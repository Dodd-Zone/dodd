# Overview `/`

How the work stands and where to look first. Only the first steps change something; every number and row leads to its own page.

- **First steps,** only in a new workspace: connect an agent (the command to copy), add a project, and the sentence with which your agent makes the first task. The first two are
  marked done by themselves: a connection within 2 minutes, a project at once. They go away with the first task, note, mission or other content, or a second project. An agent counts as connected when its
  settings (Claude Code, Codex or Antigravity) lead to this workspace, and Dodd is not switched off there; when they can't be read, the step says so and stays open. With the MCP
  server switched off (`DODD_MCP_HTTP=0`) the step says how to switch it on and gives no command, and only a stdio entry, which starts its own server, counts. Where the MCP server has another
  port than 38474, the command names it (`--mcp-port`). Where the ports leave no MCP server port, there are no steps.
- **Four numbers,** each with its last 14 days: decisions waiting, overdue tasks, due today, failing jobs ([shared counts](../tasks-and-mcp.md#shared-counts)).
- **Projects needing attention:** the first six, by 3 × decisions + 2 × overdue + 1 × due today.
- **Coming up · 7 days:** tasks and roadmap steps with a date, from tomorrow on.
- **Flow · 14 days:** tasks opened and closed per day; dropped ones count as closed.
- **Health:** one dot per job, for its last run, then the packs and the last backup of the state, marked after 7 days.
- **A push of your content that was stopped on purpose,** such as for a key in a file: an amber notice above the numbers, with the reason and what to do. It goes after the next good push.
- **A push of your content that failed:** the same notice. A missing sign-in or right to write shows at once, no network or another reason only when pushes
  have failed for 3 hours or more.
- **Since yesterday:** releases, tasks an agent closed, roadmap steps and missions of the last 24 hours.

**"–"** means it can't be read, **"4+"** that a part is missing; the alert above or the line under the number says why. Tasks, roadmaps and questions show a change at once; job runs, packs and backups every 2 minutes.
