---
type: Changed
summary: "A project's page has one header with its numbers and repositories, and six tabs: Overview, Tasks, Missions, Roadmaps, Context and Settings."
---

## What changed

- The header shows how the project stands, its last change, its repositories with **Copy path**, and four numbers: Open,
  Overdue, Waiting on me and Done this week. It stays while the tabs change.
- **Overview** shows the project's facts, active missions, roadmap progress, recent tasks, the agents that work on it now
  and what happened last. "1 waiting" at a mission opens what waits; with several, it opens the mission, which names each.
- **Tasks and Missions** are the whole lists of the project, with search, filters and order; Tasks also has the board and
  **Create task** with this project chosen. "Open in Tasks", "Open in Missions" and "Open in Roadmaps" lead to the pages of
  all projects with the same filters.
- **A task or a mission opens beside the tab,** on a phone in its place. Back and Escape lead back to its row.
- **Knowledge > Project context** is now the Context tab of each project, and **App access** is a section of Settings. The old addresses
  lead there, with their search and open source. A project's own reports and its app come after Dodd's tabs.
- A mission that names no project belongs to the project whose `link` in the task settings is that mission.
- A file that is damaged or may not be read is named, and its number is a dash, not 0. A value of a project that has nothing yet says "No value yet".
- `missions`, `roadmaps`, `context` and `configuration` are now names of Dodd's own. A page of yours in `ui.nav`, or an HTML file in the project's folder,
  with one of these ids keeps its name and its place under another id, and the project's page says so. A `ui.defaultTab` with the old name still opens that page, and `ui.defaultTab: settings` opens the Overview.
- The guard that keeps an agent's browser away from a project's App access covers `?tab=settings`, too.
