---
type: Added
summary: "Roadmaps say which project they belong to, and the roadmap list names stream files that can't be read"
---

## What changed
`roadmap_list`, `roadmap_get` and `@dodd/roadmaps` return `project`, the project's key: `project:` in `roadmap.yaml` or the README, else the one project all the roadmap's missions share. A `project:` line that names no registered project is listed in Library > Health. The list also returns `streamErrors` for streams that can't be read. See `docs/tasks-and-mcp.md`, "The project of a roadmap, and stream files that can't be read".

## Upgrade steps
- **Optional:** add `project: <key>` to a roadmap whose missions don't share one project.
