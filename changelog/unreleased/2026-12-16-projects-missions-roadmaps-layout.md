---
type: Fixed
summary: "Projects, Missions, Investigations and Roadmaps: one open-task count, no cut columns, clearer progress bars."
---

## What changed
- **Projects:** the header counts every open task once ("13 open · 11 in projects · 2 without a project", the last part links to Tasks), the same set the Tasks page lists. Open tasks under a free-text project label no project claims are counted too ("· 1 under other labels") and listed under the register. The tasks with no project now sit under the register instead of below the whole inspector. From 1241 to 1439 px the Repositories column gives way beside the inspector, so Decisions and the Details buttons stay in view across the whole range. Widget tiles on a project page keep a bounded width, and the date and time of "Updated" stay together.
- **Missions:** when the list is narrower than 1100 px (whatever the window width, since the inspector takes a different share at each) the Checkpoints and Next step columns give their room to the mission name; the checkpoint count and next step show as one line under the name, and only when there is something to show.
- **Investigations:** the compact row (1280 px and below) lays its facts side by side, names "Tickets" and "Last reviewed", and wraps instead of scrolling sideways at 320 px.
- **Roadmaps:** the progress bar shows completion only, so a roadmap with nothing done is an empty bar. The Doing legend dot is blue, apart from the green Done dot.
