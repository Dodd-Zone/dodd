# Mission page

A mission has a page of its own, `/missions/<slug>` (frame `0054`, `components/missions/MissionPage.tsx`). The panel's "Open full page"
leads there. The panel shows the eight most urgent open tasks with a link to the rest, and its README record leads to the page.

- Under the title when it started, its last activity and an agent that works on it now. Three numbers lead to their sections:
  checkpoints done, open tasks (yours and the agents') and what waits on you.
- **Waiting on me**, **Checkpoints** by stream (a stream with work left is open, its roadmap is a link in its header) and **Tasks**,
  the finished ones folded. A link to `#waiting`, `#checkpoints`, `#tasks` or `#readme` leads to that section.
- **README**: the file as it stands, without its first heading (the title stands over the page already), with its frontmatter folded as "Details" and its path
  to copy. It stands beside the work where the window is wide.
- A task opens over the page (`?task=<id>`), and closing it leads back to the mission.

Since this page exists, `/missions/<slug>` no longer redirects to `/missions?mission=<slug>`.
