---
type: Changed
summary: "The search (Ctrl K) finds everything by name, grouped by kind."
---

## What changed
- Ctrl K now finds tasks, projects, missions, roadmaps, what waits in Review, Library documents, lessons, jobs and sessions, beside pages and commands. A project, mission or roadmap whose whole name you typed comes first.
- `#` narrows to tasks and `>` to commands. It says what it could not search.
- The command "See what happened today" is gone.
- For people who build on Dodd: `GET /api/names` gives the same results, by title, key or id. What could not be read is named in `unread`.

See `docs/dashboard/command-palette.md`.
