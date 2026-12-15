---
type: Fixed
summary: "Today and Roadmaps counts now match what they name: every planned task, the Tasks page's open count, waiting and blocked apart, and release decisions as waiting on you."
---

## What changed
- Today's Planned today lists every open task planned for today or earlier; it was taken from the top five picks, so a sixth planned task vanished from the filter.
- The `planned` scope now counts every open task planned for today or earlier, started, waiting and blocked ones included (it was to-do tasks only), so Today, the brief's "Planned for today" and `/tasks?scope=planned` (and MCP `task_list` with `scope: planned`) list the same tasks.
- Today's All open shows the same open count as Tasks. When it lists fewer, a line says how many it shows and what it leaves out, with a link to all open tasks; Can work on reads "top 5 of N" when it is cut (", 1 shown as Now" when Now shows one of the picks).
- Today's Blocked filter is now Waiting or blocked, with the split ("2 waiting · 0 blocked") from the same scopes as the Board's columns.
- Roadmaps: a question asked by a stream step's task now counts in that stream, so a stream card no longer says "0 waiting on you" above a waiting release decision. The register, its heading, the stream cards and the brief count through one function (`tallyWaiting` in `@dodd/roadmaps/waiting`) and say "1 decision" or "1 action" instead of "1 step". Across roadmaps (the register heading, the "Waiting on you" list, the brief) a complete or archived roadmap's leftovers no longer count.
