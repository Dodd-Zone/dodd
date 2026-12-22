---
type: Fixed
summary: "Opening a roadmap or project page only reads — a Refresh button fetches pull request states and feed values"
---

## What changed
A roadmap page no longer asks GitHub for pull request states on load, and a project page no
longer fetches its widget feeds while rendering. Both show the cached values with their age.
**Refresh** fetches them (`POST /api/roadmaps/pr-status`, `POST /api/projects/<KEY>/feeds`)
and says what failed. Nothing refreshes them on a timer. A revoked feed's cached file is now
deleted by Refresh or an app's feed read, not by a page view.
