---
type: Added
summary: "A search by name over everything in the dashboard — `GET /api/names` finds tasks, projects, missions, roadmaps, waiting reviews, Library items, lessons, jobs and sessions by title, key or id"
---

## What changed
One index over the names, kept in memory and read again when the files change, for the search of the redesigned dashboard. No page uses it yet; the palette works as before. What could not be read is named in `unread`.
