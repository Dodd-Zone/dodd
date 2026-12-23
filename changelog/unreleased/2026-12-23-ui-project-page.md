---
type: Changed
summary: "A project's page has one header with its numbers and repositories, and six tabs: Overview, Tasks, Missions, Roadmaps, Context and Settings"
---

## What changed

- The header shows how the project stands, its last change, its repositories with **Copy path**, and four numbers: Open,
  Overdue, Waiting on me and Done this week. It stays while the tabs change.
- **Overview** shows the project's facts, active missions, roadmap progress, recent tasks, the agents that work on it now
  and what happened last. Each part is read by itself.
- **Tasks, Missions, Roadmaps and Context** are new tabs. A project's own reports and its app come after them. Back
  returns to the tab before.
- **Knowledge > Project context** is now the Context tab of each project, and **App access** is a section of Settings. The old addresses
  lead there, with their search and open source. A proposal that you are writing there stays when the document changes meanwhile, and says so.
- A file that is damaged or may not be read is named, and its number is a dash, not 0. A number that may miss something
  has a plus ("9+").
- A task past its day says **Overdue**, on the Tasks page too, and a mission without checkpoints shows no empty bar.
- `missions`, `roadmaps` and `context` are now names of the page's own tabs. A page of yours in `ui.nav` with one of these ids needs another
  id; the project's page names it. `ui.defaultTab: settings` opens the Overview.
- The guard that keeps an agent's browser away from a project's App access covers `?tab=settings`, too.
