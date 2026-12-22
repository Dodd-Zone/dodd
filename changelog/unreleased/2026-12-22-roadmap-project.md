---
type: Added
summary: "Roadmaps say which project they belong to, a roadmap can be closed by hand, and the list names stream files that can't be read"
---

## What changed
`roadmap_list`, `roadmap_get` and `@dodd/roadmaps` return `project`, the project's key: `project:` in `roadmap.yaml` or the README, else the one project all the roadmap's missions share. A `project:` line that names no registered project is listed in Library > Health. The list also returns `streamErrors` for streams that can't be read. See `docs/tasks-and-mcp.md`, "The project of a roadmap, and stream files that can't be read".

A roadmap with `status: complete` and a `closed: YYYY-MM-DD` date now reads as complete, also with open steps ("Closing a roadmap by hand" in the same page). Without the date the steps decide, as before. A roadmap that already has both lines changes to complete with this release.

## Upgrade steps
- **Optional:** add `project: <key>` to a roadmap whose missions don't share one project.
