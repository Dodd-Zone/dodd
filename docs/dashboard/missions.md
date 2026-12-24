# Missions `/missions`, `/missions/<slug>`

The list of missions, built with the page kit (frame `0044`, `components/missions/MissionsList.tsx`). An old
`/missions?view=map` link shows the same list.

**List.** One row per mission: its project's key, title, checkpoints (done of all, a bar for the rest), its last activity, whether an
agent works on it now, how many decisions wait on you, and its status. The search matches the title, the folder's name and the project; the filters are Project and
Status (Active unless you choose another), the orders last activity, progress and title. All of it is in the address:
`q`, `project` (keys, or `none`), `status` (`draft`, `active`, `on-hold`, `complete`, a word of your own, `all`), `sort`.
A mission whose README can't be read has no status, so it is named above the list instead of standing in it.
**Last activity** is the same here, on the project's page and in the project's own last change (`lib/mission-activity.ts`): the latest
of the mission's tasks (`updated`), its session logs and its own days. A log counts with the time of its file, but no later than the
day in its folder's name; the mission itself in the same way with the latest of `updated`, `date`, `started`, `created` and the day in its
folder's name. So a copy, a fresh checkout or an edit of many files at once makes nothing look new, and neither does a change of status.

**A mission** opens beside the list (`/missions?mission=<slug>`):
- **Status** is a button with every status of the content model. After a confirmation that line of the README is changed and no other, and the panel, the
  row and the counts show the new one. A failed change says why beside the button and keeps the old one; when somebody else has changed
  it meanwhile, nothing is replaced (`POST /api/missions/move` answers 409 when `fromStatus` is another one by now).
- **Waiting on me** and **Agent working now** come from `GET /api/ties`, which the browser reads after the page (`useTies`).
- **Checkpoints by stream.** A checkpoint is a step of a roadmap stream whose `mission` names the mission (a stream with none
  belongs to its roadmap's one mission, when the roadmap names exactly one). Nothing is stored: they are the steps `/roadmaps` shows. The
  first stream with work left is open. A step says what it says on its roadmap: Waiting while a question or an action of yours
  holds it (the bar counts it as waiting, not in progress), Late once its day has passed. By when it was due stands beside it then, also with a task and also while it waits or is
  blocked. It says whether it can begin, or what it waits on; an open one without a task also whose it is and by when.
- **Open tasks**, the eight most urgent with a link to the rest, and **Linked records**: the project, the roadmaps and the README, which leads
  to the mission's own page. So does **Open full page**.

**The mission's own page** (`/missions/<slug>`, frame `0054`, `components/missions/MissionPage.tsx`):
- Under the title when it started, its last activity and an agent that works on it now. Three numbers lead to their sections:
  checkpoints done, open tasks (yours and the agents') and what waits on you.
- **Waiting on me**, **Checkpoints** by stream (a stream with work left is open, its roadmap is a link in its header; a step says
  the same as in the panel) and **Tasks**, the finished ones folded. A link to `#waiting`, `#checkpoints`, `#tasks` or `#readme` leads
  to that section.
- **README**: the file as it stands, without its first heading (the title stands over the page already), with its frontmatter folded as
  "Details" and its path to copy. It stands beside the work where the window is wide.
- A task opens over the page (`?task=<id>`), and closing it leads back to the mission.

**What belongs to a mission.**
- A task belongs to a mission when its `links` has `[[<the mission's folder
  name>]]` (a task filed under a task project, such as `ATLAS-12`), or when its
  `project` is the folder name (how tasks were filed before task projects). A
  task that links several missions shows on each. A task that names no mission
  shows on the one its task project's `link` is about, when that is a mission.
- A mission whose README has `project: <KEY>` shows that key, and the project
  filter matches it.
- What waits on you is at the mission as "Ties" in [Review](../dashboard.md#review-review) says. What belongs to no mission is on Review and Tasks.
