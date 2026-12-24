# Dashboard

A project's Context tab (`/projects/<KEY>?tab=context`; `/library/project-context` leads there) shows what agents are
given of the project: its sources, shared and its own, with a search in them; its purpose; the knowledge updates that wait or
were decided; and related projects (frame `0052`, spec 6.7). A source opens in the panel beside them, formatted or raw. It uses the same scoped
knowledge service as MCP and `/api/project-context`, and changes nothing: agents propose, and Review decides. The page's
loader is `app/projects/[key]/tabs/context/load.ts` over `lib/data/project-context.ts`; the panel reads
`GET /api/projects/<KEY>/source?id=`. Each update also has the older
update review page (`/review/updates`, under Review since v0.53; the old `/library/project-context/updates` redirects). It says where the proposal stands in one word with a
glyph (Pending: not attempted, Blocked: base changed, Changed since applied, Interrupted: needs
reconciling, Applied, Reconciled), lists every file with its outcome (Written, Original kept, Not attempted,
Changed elsewhere, or Unknown when an interrupted write may have started), shows each file's diff with the
file's own line numbers, keeps the digests in a details panel, and has an explicit apply confirmation and
separately reviewed restore proposals. A single file's interrupted apply is recovered by applying again; an
interrupted set is reconciled first. **Open the technical workstation** (`&mode=workstation`, frame 0100) shows the same proposal and the same decision file by file: a navigator of the affected files with each outcome word and base, one file's diff at a time (**Unified** or **Split**, side by side; a phone is always unified), **Full digests** on request, and **Return to document review**. Updates use
`/api/knowledge-updates`; only the page's own click applies (agents propose, the user applies). Neither flow launches agents. See
[project-context.md](project-context.md).

The dashboard is `apps/control-plane`, a Next.js 15 (App Router) app, at
<http://localhost:38472>. Pages are server-rendered from the workspace on each
request. A progress bar appears as soon as you click a link. Built-in pages
show a skeleton while their data loads. Pack routes resolve whether the pack
exists before streaming the response, so missing packs return HTTP 404.

The root layout is dynamic too, including routes whose page body runs on the
client. Its navigation, pack entries, counts and staging banner come from the
running workspace, so a production bundle built against a staging copy does not
carry that copy's shell into another workspace.

**Who may call it.** `middleware.ts` answers a request (page or `/api`, any method)
only when its Host is `localhost`, `127.0.0.1` or `[::1]` (any port), or a name in
`DODD_TRUSTED_HOSTS`; anything else gets 403, reads included, which stops a
DNS-rebinding page from reading the dashboard. `/_next/static`, `/_next/image` and the
favicon are exempt. Dodd's own callers address `127.0.0.1` or `localhost` and pass:
the Dodd MCP server (`/api/brief`, `DODD_DASHBOARD_URL`, default
`http://127.0.0.1:38472`), `doctor.mjs` (`/api/workspace-config`), the release smoke
test, and the pages' own browser fetches (same origin). If `DODD_DASHBOARD_URL` names
a host that is not loopback, add that host to `DODD_TRUSTED_HOSTS`. A reverse proxy
or tunnel must forward a loopback Host; a remote-access pack's gateway rewrites it to
`127.0.0.1:<port>`. Writes also need a matching Origin when the caller sends one
([architecture.md](architecture.md), "Safety rails").

**Content-Security-Policy.** `middleware.ts` puts a CSP on every page (not on `/api`
JSON), built by `lib/csp.ts`: `script-src 'self'` with a per-request nonce and
`'strict-dynamic'` (Next stamps the nonce on its own scripts; the root layout is
dynamic, so every page is rendered per request), `connect-src 'self'`,
`style-src 'self' 'unsafe-inline'`, `img-src 'self' data: blob: https:` (a picture from
another website, once you have pressed its button), `object-src 'none'`, `base-uri`, `form-action` and
`frame-ancestors 'none'`. An injected `<script>`, an `onclick=` attribute or a
`javascript:` link has no nonce and is refused by the browser; this is the second
layer behind the Markdown sanitiser. `DODD_CSP` picks the mode: `report-only` (the
default for now: the browser logs violations in its console and blocks nothing),
`enforce`, or `off`. `DODD_CSP_EXTRA` adds script sources (an origin) for a mod that
loads a remote script. Both are read per request.

**Markdown links.** Rendered markdown keeps only http(s), mailto, anchors and
relative addresses in `href` and `src` (images also allow `data:image/png|jpeg|gif|webp`).
The address is judged after decoding HTML entities and dropping whitespace and
control characters, so `javascript&colon;x` and `java<tab>script:x` become `#`;
`&` is escaped in the attribute (`lib/marked-safe.ts`, `render-safety.selftest.ts`).

**Pictures from other websites.** Rendered Markdown (a document in the Library, a roadmap's notes, a
project source) asks no other website for a picture until you press its button. In the picture's place
stands a box with its description, "From example.com" and **Load picture**; a picture inside a line of
text is a small button with its description, and one inside a link gets its button beside the link.
Pressing it, by pointer or keyboard, loads that one picture and moves the focus to it. Nothing is
remembered: after a reload it asks again. When a picture fails the box says "Picture could not be
loaded" and keeps the button. Pictures from the workspace, built-in `data:` pictures and addresses on
the dashboard's own host (as the browser knows it, so also through a tunnel) load as usual. With
`DODD_CSP=enforce` only `https:` pictures can load, as `img-src` says; an `http:` one reports that it
could not be loaded. The code is `lib/outside-pictures.ts`, used through
`components/ui/RenderedDocument.tsx`, the only component that puts rendered Markdown into a page.

## Layout

The menu follows component sheet 0009; the rest of the shell follows frames 0149 (desktop) and 0150 (phone), with owner decisions Q82, Q83,
Q89 and Q90 (`components/shell/`, `lib/nav.ts`, `app/styles/shell.css`).

**Rail.** The menu on the left, 208px, or 64px once collapsed: the Dōdd mark, then seven
destinations, always in this order, then the owner (`identity.name`) and "Instance: <name>"
(`instance.name`, left out when it is not set) at the foot. It is built from `@dodd/ui` parts
(`RailNav.tsx`, `app/styles/dodd-rail.css`), has no page rows and draws no key boxes.
- **Overview** (`/`): how the work and the workspace are doing. See [Overview](#overview-).
- **Review** (`/review`): what waits for your decision, with a count beside it as an
  amber tag ("–" when it could not be read; a screen reader hears "3 waiting for a decision"). See
  [Review](#review-review).
- **Projects** (`/projects`): the register and each project's page.
- **Work**: Tasks, Missions, Roadmaps, Inbox and Inbound. Work opens Tasks
  (Missions when Tasks is hidden).
- **Knowledge**: the Library's sections: Library (`/library`), Lessons, Proposals,
  and Health (`/library/<section>`).
- **Activity**: Sessions (`/sessions`) and Feed (`/activity`, the activity feed).
- **System**: Jobs (`/system`), Versions and updates (`/system?tab=versions`: the core and
  every installed pack) and Providers (`/system?tab=providers`). A pack's own pages
  (`/packs/<pack>/<page>`) mark System too.
- The rail follows the address: a mission's page marks Work, whatever project it
  belongs to. Old addresses redirect: `/pulse` to Jobs, `/system?tab=activity` to
  Feed (its `?days=` and `?area=` become `?since=` and `?type=`), `/status` and `/packs` to
  Versions and updates.
- An address that moves is one row in `lib/redirects.mjs`. A row can wait for a page
  file: `/missions/<slug>` opens `/missions?mission=<slug>` until that page exists, and `/pulse`
  opens `/system?tab=jobs` once its own page is deleted. The pages of the redesign
  are listed in `lib/nav.ts` with `ready: false`, which keeps them out of every menu.
- `display.pages` hides workspace pages from the tabs and the search box
  ([configuration.md](configuration.md)); their addresses still work.
- Keys `1`-`7` open the destinations: Overview 1, Review 2, Projects 3, Work 4,
  Knowledge 5, Activity 6, System 7.
- The button at the foot collapses the menu to its icons. Every entry then shows its name as a
  tooltip and keeps it for a screen reader. The choice is one word in the cookie `dodd.rail`
  (`lib/rail-cookie.ts`), so the first HTML already has the right width; staging and the real
  dashboard on one PC share it.

**Top bar** (`app/styles/dodd-topbar.css`, component sheet 0009). One bar on every page: the page's title with
one line beside it, then "Search everything" with Ctrl K (the palette) and Capture (the capture dialog, as `n`
does). A page's `PageHeading` gives the title and the line; the shell draws them in the bar (`TopBar.tsx`,
`PageTitle`). A page that is one of its destination's tabs (`/tasks`, `/library/lessons`) is titled
with the destination (Work, Knowledge); any other page (`/projects/ATLAS`,
`/tasks/settings`) keeps its own title. Before the page hydrates, the bar shows the
destination's name and the h1 stays in the page for screen readers. A title or line that does not fit
is cut and shows its whole text as a tooltip. At 1024px and below search shows its icon and Ctrl K.

**Tabs.** Under the title on Review, Work, Knowledge, Activity and System: the
destination's pages as links, the current one underlined in emerald. Inbound and Dodd
status show their counts. Review has two of the same kind, Waiting (with its count) and History. A project brings its own tabs in the same place and look (`.dodd-tabs`).

**Trail.** A page inside another one (a project, a roadmap, a pack's page, Task settings, a lesson change, a knowledge
update) gives `PageHeading` its `trail`, the pages above it, outermost first. They stand as links over the title
(`Trail.tsx`) in place of the destination's tabs, so such a page needs no "Back to …" link of its own. In a window of 1024px or
less, everything after the second page shortens to "…".

**Phone (760px and below; `app/styles/dodd-phone.css`, component sheet 0009).** No rail. The top bar is
the page header and draws no search or capture: the mark at the left, the title and its context line at
the right. A long title wraps; the context line is one line. On a detail page Back takes the
place of the mark: it returns to the page before when that was one of the dashboard's, else to the page above
(`lib/page-back.ts`). The
tabs are one scrolling row, 44px high, with a fade at its end; a page with a trail has none, and Back is the way out. A tab bar is fixed to the bottom over the safe area:
Overview, Review (with the same count), Capture (the capture dialog), Work and More, and
every page ends with room for it. More (a modal sheet, frame 0186) has Search, jump or
run a command and Refresh this page; the pages of Knowledge, Activity and System; Installed
packs (each pack's pages with the pack's id, or its About page); Work's Task settings; and
at the foot the unread reports, active missions and incidents (`?` when a count could not
be read) and the owner with the date. Work's own pages are its tabs.

**One frame.** Every page pads itself with the same two values (`--frame-px`, `--frame-pt`, in
`app/styles/page-frame.css`: 28px sides and 14px top, 16px sides on a phone), so the title sits
in the same place on every page. List pages stay left-aligned and stop growing at
1720px, including the inspector.

## Look

The look is Carbon, the v0.50 design system.
- **Dark only.** There is no light theme; the dashboard ignores the OS setting.
- **Emerald** marks what is interactive and selected, and fills the one committing
  action on a screen. **Platinum** fills the primary open action (Q89). Coral, amber, emerald and blue mean only blocked,
  attention, done and active, and always come with an icon and a word, so a status
  reads with the color removed. Violet marks protected files and proposals.
- **Shape.** Flat panels, fine dividers, 5px corners. No glows and no gradients.
- **Tokens** come from the component library, `@dodd/ui` (`packages/ui`, `--dodd-*`), loaded
  first in `app/globals.css`. `app/styles/tokens.css` keeps the names the pages use: the `--brand-*`
  values, which point at the library's tokens or hold a value of their own where the two still differ, and the app's
  own names (`--surface-*`, `--fg-*`, `--accent`, `--primary`, `--ok`, `--warn`,
  `--danger`, `--info`, `--protected`) pointing at them. New code uses `--dodd-*`;
  `scripts/theme.selftest.ts` pins the values.
- **Lint gates** stop new raw colors, raw controls and legacy classes; today's
  violations are counted, and no rule's total may go up. `apps/control-plane/gates/README.md` lists the
  rules and the `gates` and `gates:prune` commands.
- **Fonts** ship with the dashboard (`app/fonts/`, declared in
  `app/styles/fonts.css`): Space Grotesk for titles, Inter for text, JetBrains Mono
  for ids, digests, code and key hints. Each is under the SIL Open Font License
  1.1, with its licence beside the files. Nothing is fetched, so the page CSP keeps
  `font-src 'self' data:`.
- **Type scale** (Carbon v0.53): the only sizes are 30, 18, 16, 14, 13 and 12px,
  as `--text-*` tokens in `tokens.css` with the roles in `app/styles/text.css`
  (18px page title, 14px titles, 13px interface text, 12px labels). JetBrains Mono
  12–13px is the **mono role**: record keys, paths, digests, times, counts, context
  lines, column headers, field names and status words; never prose, titles or
  button labels. Labels are sentence case (no uppercase). The theme selftest fails
  on any other size in a stylesheet or inline style, and on an uppercase label.
- **Components.** The shared Carbon pieces are in `components/ui/`: `Button`
  (32px, 44px on a phone: primary is emerald for the one action that commits a
  decision or a write, open is platinum for the primary open action (at most one per
  page, panel or dialog: the button that opens what it is for, such as Inbox's Process
  note, a processed note's Open <key>, a mission's Open in
  workbench, an error page's Try again or the not-found page's Go to Overview; any other
  open action there is secondary), then
  secondary, danger on a coral tint, quiet; a disabled button can show why in mono),
  `StatusTag` (a 20px tinted tag with 3px corners, a glyph and a mono word), `tagTone()` (maps a
  status word to todo, doing, blocked, waiting, done, protected or off), `Segmented`
  (a joined control for a page's views or queues) and `FilterChips` (square chips
  with counts), both buttons or links, 44px on a phone. The due, priority and
  state badges, mission status and `.pill`/`.s-chip` tags share the
  tag look; the register table (`.tbl`) has mono headers, 1px rules and 44px rows.
  There are no pills: `--radius-full` resolves to the 5px control radius. `Field`
  (label, hint and error wired to the control), `Inspector` (beside the
  list, a sheet under 1240px, a full page on a phone) and `LineDiff`
  (`lib/line-diff.ts`).
- **Page frame.** `PageHeading` (title row; on a phone the top bar, with Back on a
  detail page), `PageTabs` (links for a page's own addresses such as `?tab=`)
  and `RegisterLayout` (list beside an `Inspector`)
  are in `components/ui/PageFrame.tsx`. No page uses them yet; the redesign moves
  pages onto them one at a time.
- **State kit.** `components/ui/StateBlocks.tsx` holds the four blocks a page uses
  for what it could not show as usual: `LoadingBlock`, `EmptyBlock`, `ErrorBlock`
  (names its source) and `PartialBlock` (each part's outcome in words). Each is an
  icon and a word with an accessible name; empty and error look different on
  purpose. Page-level loading is `PageLoading`, which the Sessions pages now use
  too. `app/error.tsx` is the error boundary inside the shell: a page that throws
  shows it instead of Next's default page (digest only, never the message), with
  Try again (it refreshes the route's server render, then resets; `reset()` alone
  re-renders the failed response) and a link to Overview. `app/global-error.tsx` covers
  the layout itself; its Try again reloads the page.
  Pages move onto the blocks slice by slice.
- **Icons** are an original line set in `components/ui/Icon.tsx`. Icons are muted
  unless a component gives them a status color.
- **Controls.** Single-line fields are 36px high (44px at 760px and below). They
  share the `--surface-0` background with multiline fields. Links
  use the text color with an accent underline. Dropdowns use the dashboard's own
  control (`components/primitives/Select.tsx`), dates and times the pickers of
  `@dodd/ui`; never the browser's. Text fields that suggest (a task's
  project and labels) use `Combobox.tsx`, not a `<datalist>`.
- **Dialogs.** A confirmation or a notice opens the dashboard's own dialog
  (`components/shell/AppDialog.tsx`, `askConfirm` / `showNotice`), never the
  browser's `confirm()` or `alert()`. Every dialog (the palette, Capture, Process
  and these) keeps Tab inside it, closes on Escape and gives focus back to the
  control that opened it (`lib/use-modal-focus.ts`). One that comes up while the reader types
  takes the focus itself, not a button, so the next space or Enter doesn't answer it unread. The Inspector does the same where it
  is a sheet; beside the list it closes on Escape too (not while a dialog or the palette is
  open or focus is in a text field) and returns focus to the row. The Sessions detail is the
  shared Inspector too.
- **One history contract for details** (`lib/use-detail-param.ts`). Every detail is in the
  address: `/tasks?task=`, `/inbox?note=`, `/missions?mission=`, `/review/activation?group=`,
  `/sessions?id=`, `/system?job=`, and `?task=` on a roadmap. Opening one from
  the list adds a history entry, so Back (a phone's back gesture) closes it, also when the
  first choice is made with the arrow keys; switching to another
  record replaces it, so one Back still returns to the list. The ✕ and Escape go
  back to the page of the dashboard you came from: the list, or the mission a task was
  opened from. They stay on the page and only drop the record when the entry before is the
  same page with anything else in its address (a filter or search changed while the record
  was open is kept), after a deep link, in a new tab, after another site, and in a browser
  without the Navigation API, so closing never leaves the dashboard. The page you land on
  is read again, so a delete or a status change made just before closing shows, unless the
  dashboard doesn't answer or is a newer build: Next would then load the whole page anew, and
  what was typed would be gone. A roadmap, System and Sessions write the address with the browser's own history (their
  server render does not read it). A page with no register column (a roadmap)
  shows the Inspector as the sheet at every width (`overlay`).
- **One way to keep filters in the address** (`lib/filter-params.ts`). A page describes its
  parameters once and reads and writes them through the module: several values are comma
  separated, `project=none` is the unfiled tasks, a default is left out, an unknown value is
  dropped (a list and the Feed keep it: nothing answers to it, and they say so), and a change replaces the address (no history entry) and keeps the open record.
  The rebuilt pages use it. `lib/old-addresses.ts` holds the old queries with their new
  names; Tasks calls it, and each other page does once it is rebuilt.
- **Wrap, don't clip.** A shared button (`.s-btn`) wraps a long label inside its column, and a
  machine value in a facts list (`dd > .t-mono`, a folder path) wraps instead of being cut; a
  long path has a copy button beside it (`Path` of `@dodd/ui`). The page
  container scrolls sideways rather than hiding what is wider than it. A sideways scroller inside a page
  (the board, a register table) must be `position: relative`, so absolutely positioned text in it
  (`.sr-only`) is clipped by it instead of stretching the page.
- **Phone height.** The phone's scroll container is `100dvh` tall (`100vh` as the fallback), so
  Android Chrome's address bar cannot push the last rows under the tab bar, and the viewport is
  `viewport-fit=cover`, so the safe-area insets apply (`.app` pads left and right for a landscape notch).
- **Text contrast.** Every text color passes WCAG AA on every surface. `--fg-faint`
  is the faintest text color; `--fg-4` is for lines and fills only.
- **Narrow screens.** Under 760px a table drops the columns marked `optional` (in
  `components/primitives/table.tsx`; secondary ones such as Updated or Assignee) and
  long titles wrap, so no page scrolls sideways. The rail is hidden; the top bar is the
  page header (Capture is in the tab bar, search in More).

## Pages

### Overview `/`

How the work and the workspace are doing, and where to look first. The page changes nothing: every number, row and
failure leads to its own page. It is
`components/overview/Overview.tsx`; its loader is `lib/pages/overview.ts`.

**Four numbers** from the [shared counts](tasks-and-mcp.md#shared-counts), each with its last 14 days as a line and a link to what is
counted: decisions waiting (by kind; the same number as at Review in the menu and on its page), overdue tasks (with
the oldest), tasks due today (how many are the agent's, how many are due tomorrow) and failing jobs (with the latest
failure). The change since yesterday is shown only when yesterday is known. A number that can't be read is "–". One read in part
has a "+" ("4+"; a 0 is then "–"), and the line under it says why: "GitHub isn't loaded yet".

**Projects needing attention.** Up to six projects in the order of the counts (3 × decisions + 2 × overdue + 1 × due
today), with the state word of the Projects list. The line under them says how many more have work waiting and how
many are quieter. A project label on tasks that is no project has no page, so it is only in the numbers.

**Coming up · 7 days.** Tasks due from tomorrow to seven days ahead, and roadmap steps that have a date.

**Flow · 14 days.** Tasks opened and closed per day. "Closed" counts dropped tasks too. The total of closed tasks leads to that list.

**Health.** The job runs of the last 24 hours as dots; a failed job leads to its page. A run that ended but needs a
look says "Check result", and a job that ended well after a failure says "failed, ok since". Below: the packs (and which have a newer release)
and the last backup of the workspace's state, which is marked when it is older than 7 days or when there is none. A job whose latest
run is older than 24 hours still counts with that run, so a weekly job that failed stays here until it ends well. "scheduler is off" and
"all jobs are paused" stand at the jobs when one is switched on that can't start. Only when all of this could be read and nothing is
wrong is it one line, "All healthy", which leads to System.

**Since yesterday.** What was finished in the last 24 hours, from the activity feed: releases, tasks an agent closed, roadmap steps
and missions. When there is nothing, the page says that none of these was finished; what you did yourself isn't listed here.
An entry that came after you last saw the page has a green line under its check for 10 minutes. When you last saw it is
kept in this browser (`dodd.overview.seen`), never in the workspace.

**Old addresses.** `/today` leads here, `/?task=T-1` to `/tasks?task=T-1`, and `/?question=Q-1` to `/review?item=question:Q-1`.

**When it reads.** A change to a task, a roadmap, a question or the activity log shows at once (`/api/overview/events`).
Job runs, packs and backups show at the next read, every 2 minutes while the page is visible. After 5 minutes without a
good read the top bar says "Not updated for 6 min" (then hours, then days), with Retry.

**A source that can't be read** is named in one alert above the numbers, "Some of this page can't be read: Questions", with
the reasons, what to correct, and Retry. The part that needs it says what isn't known, and the other parts stay. What only makes the
decisions waiting uncertain (lesson candidates and changes, ideas, feedback reports, a tab of Inbound) is said at that number, without an
alert. Only a source that does not exist counts as empty.

**Layout.** At 1920×1080 the page fills the window: two thirds and one third, and "Coming up" and "Since yesterday"
scroll by themselves. On a lower window the page scrolls. Below 1280px the numbers stand two by two. At 1240px and under it is one column,
and "Coming up" ends after 20 rows with "All upcoming". A phone shows the numbers two by
two, then the projects, health, four entries of "Since yesterday", what comes up and the flow.

### Missions `/missions`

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
  first stream with work left is open. A step says whether it can begin, or what it waits on;
  an open one without a task also whose it is and by when.
- **Open tasks**, the most urgent first, and **Linked records**: the project, the roadmaps and the README in the Library.

**What belongs to a mission.**
- A task belongs to a mission when its `links` has `[[<the mission's folder
  name>]]` (a task filed under a task project, such as `CSA-12`), or when its
  `project` is the folder name (how tasks were filed before task projects). A
  task that links several missions shows on each. A task that names no mission
  shows on the one its task project's `link` is about, when that is a mission.
- A mission whose README has `project: <KEY>` shows that key, and the project
  filter matches it.
- What waits on you is at the mission as "Ties" below says. What belongs to no mission is on Review and Tasks.

### Projects `/projects`, `/projects/<KEY>`

Projects is a destination of its own. `/projects` lists the projects on the page kit: one row per project with its key,
name and purpose, its open, overdue and due-today tasks, the decisions waiting on you, its last change (the latest of
its tasks and of what happened in its missions) and how it stands. A row opens the project's page. The numbers are those of Tasks for
that project; one that can't be read is a dash. **Needs attention**: a decision waits for you or a task is overdue.
**On track**: a task is due today, or something changed today or yesterday. **Quiet**: everything else. **Unknown**: something that can't be read could change the answer. A paused or
archived project shows that word. The rule is `projectState` in `lib/pages/projects.ts`. Under **Sort: Attention** a
decision counts 3, an overdue task 2 and one due today 1; equal projects stand by their last change. `q`, `status`
(Active first) and `sort` are in the address.

A project is listed when it has a `content/projects/<slug>/project.yaml`, or when only the task settings carry it.
The line in the top bar counts the open tasks without a project and links to them. A task file that can't be read is
named above the list and is in none of the numbers. Above the rows are the labels on
open tasks that are no project, each with a link to its tasks, and the project files that do not validate, with the
file and the open tasks that wait on it.

`/projects/<KEY>` is the project's page (frame `0051`): the trail "Projects › KEY", a header, and one open tab.
The header holds the key, the name, how the project stands (by the rule above), its last change, its repositories, each
with **Copy path** for its folder on this PC (`.dodd/machine.yaml`), and four numbers from the shared counter: **Open**,
**Overdue**, **Waiting on me** and **Done this week** (finished tasks of the last seven days, today among them, against the
seven before; a dropped task isn't done). Each number leads to what it counts. One that can't be read is "–", one that
misses a part has a plus ("9+"), and an alert under the header names the source. The header stays while the tabs change.

The tabs are Overview, Tasks, Missions, Roadmaps, Context and Settings, then the project's own: its reports
(`ui.nav[]`, then other `*.html` in the folder or its `views/`) and **App** when `app/view.yaml` exists. Each tab
is a page of its own in the browser's history: Back returns to the tab before it, and from the first one to where the
project was opened. Left and Right go along the tabs, Enter opens one. `ui.defaultTab` is used only when that tab is
available now, and never for Settings. An unavailable report says why in its own place; an app that is not approved or
damaged falls back to the Overview with one notice, as does a tab that doesn't exist. An entry of `ui.nav[]` whose id is
taken, or not valid, is named. An unknown key is a 404 with a link to all projects; a project whose file can't be read says so, and is
not called gone; when that happens while its page is open, the page stays under that message
(`ProjectKeeper`). Reading a page changes nothing under `content/` or `.dodd/`: a feed widget shows its cached value and how long ago it was fetched, and only its **Refresh** button fetches it again. How reports and apps are isolated, their
routes and the bridge: [project-hub.md](project-hub.md).

**Overview** (`tabs/overview/`) has, on the left, the project's facts (its `ui.widgets`, only when it has any), its active missions with
their checkpoints, the progress of its active roadmaps and the tasks that changed last; on the right the agents that work on it
now, its worktrees (only with a pack that gives [worktree facts](modules-and-packs.md#worktree-facts); each row copies
its path) and the last eight events. On a phone it is one column: facts, missions, roadmaps, agents, worktrees, tasks,
activity. Each part is read by itself, and a source that can't be read is named in its own part only.

**A tab is a folder**, `app/projects/[key]/tabs/<tab>/`, and one line in the table `tabs/table.ts`. Its `index.ts` says its id, its
name, what it reads and what draws it (`lib/pages/project-tab.ts`):

```tsx
// tabs/missions/index.ts
export const missions = projectTab<MissionsPage>({ id: "missions", name: "Missions", load: (key, query) => loadMissions(key, query), Content: MissionsTab, none: (view) => (view.rows.length ? null : "No missions yet") });
// tabs/missions/MissionsTab.tsx
export function MissionsTab({ project, view }: { project: TabProject; view: PageView<MissionsPage> }) { … }
```

`load` is a `pageLoader` and runs only while the tab is open. The page does the rest: loading, a failed read (what was
shown before stays under the alert), the names of what is missing in `partial`, the sentence of `none`, and an error while the
tab is drawn, which ends there. A list page gives `List` in place of `Content`: it gets the promise and draws those
states, its filters and its side panel itself. The address is in `useSearchParams`, and `writeFilters` changes it.
`useProjectPage()` gives the time of the page, who works on the project and what waits in it, and `refresh`. What is typed in a
tab is guarded with `useLeaveGuard(what, "tab")`; `["tab", "item"]` when it belongs to one record of the tab.

**Settings (`?tab=settings`, frame `0053`; `?tab=configuration` leads there).** One column of sections with one Save for all of
them, for every kind of project: identity (key, name, description, one more name), lifecycle (the status, and what it
does), branding (logo and colour) and presentation (the tab it opens with; the widgets are only shown). What is
changed says so at its field and in the Save bar ("2 unsaved changes: description, default tab"), and leaving asks first. A project that is only
in the task settings has the fields that they can store, and **Remove project**: it goes out of the task settings, and its tasks go to
the project that is chosen, or to none. What is only shown: the project's folder and its repositories with Copy path, and what is wrong with a
folder ("folder missing"). `logo` is a picture of the owner's device; Dodd names its file. **App access** (`#pj-access`,
[project-hub.md](project-hub.md#app-access)), where `?tab=access` leads, saves each press by itself. `kind` and `fonts` are changed in `project.yaml`.

**The form** (`GET` and `PUT /api/projects/<KEY>/settings`) is the same for a
project with a `project.yaml` (`kind: "file"`) and one that is only in the task settings (`kind: "settings"`).
It gives `revision`, `values` (name, description, status, color, aliases, defaultTab), `editable` (what this kind
can store, "logo" included), `logo` (without `href` when it can't be shown), `folder`, `repositories` (the `repos` of `project.yaml`, with the folder
`.dodd/machine.yaml` binds and `missing` when it is not on this PC) and `unread`. A save sends
`{ ifRevision, patch, logo }`: only changed values, `null` or an empty text to clear an optional one, and `logo`
as `{ type, data }` (base64, the limits below) or `null` to name none. It is one result: everything is stored or
nothing. The image is written under a name made of its bytes, never over another file, then `project.yaml`; a
settings entry is changed in place, so comments stay. A value the kind can't store, a removed alias and a name
another project has are refused (422 `issues`, shown at their fields), a changed project is 409 `reason: "changed"`, a held lock 503.
After a 409 the page reads the project again: a change of other fields stays and the save goes out once more; one of the same field is
named in the Save bar, and only a second press replaces it.
While a `project.yaml` that can't be read may own a settings entry, the entry is shown with `editable: []` and
the file named in `unread`. While any project file or the settings file can't be read, names and aliases can't change
(another project may be in it), and `unread` names the file. A save that would make another project disappear is
refused, and so is any change of a `project.yaml` written between braces or of a settings file that isn't UTF-8.
Aliases sent in another order change nothing. A comment on the changed line itself can be lost, and a description
over several lines isn't possible on an entry written in one line (`{…}`).
Only the dashboard page's own request may write.

**Branding** is per field: the Carbon defaults first, then the project's `branding`, with no third layer.
`accent` becomes `--project-accent` on the project's content region only: it colours markers and borders,
never text, status colours, the rail or any Review control. `logo` is a path inside the project folder (no
link in any component, up to 256 KiB, typed by its first bytes as PNG, JPEG, WebP, GIF or SVG) and is shown
only through `<img>`, served by `GET /api/projects/<KEY>/assets/logo` with `Content-Security-Policy:
sandbox; default-src 'none'`, `nosniff` and `Cross-Origin-Resource-Policy: same-origin`, so an SVG opened
directly cannot run script. `fonts.display|body|mono` may name a font the dashboard ships (Space Grotesk,
Inter, JetBrains Mono) or a generic family; anything else falls back. A field that cannot be used falls
back alone and Settings says so under Branding; branding never fails a page.

### Lists and their records: the page kit

A page with a list is a `ListPage` (`components/page/`); its data comes from one `pageLoader`
(`lib/pages/page-view.ts`). A record that opens from it is described once, in a `RecordKind`, and
stands beside the list from 1241px, as a sheet from 761px, as the page itself on a phone, and at an
address of its own:

```tsx
// lib/pages/missions.ts, and app/api/missions/record/route.ts: export const GET = recordRoute(loadMission);
export const loadMission = recordLoader("mission", (slug) => …); // null: there is no such mission

const MISSION: RecordKind<Mission, MissionRow> = {
  noun: "mission", param: "mission", from: "/api/missions/record", page: (slug) => `/missions/${slug}`,
  all: { href: "/missions", label: "All missions" },
  of: (row) => row.slug, known: (row) => ({ title: row.title }), header: (m) => ({ title: m.title, recordKey: m.project }),
  sections: (m, at) => <PanelSection title="Checkpoints" {...at}>…</PanelSection>,
};
const mission = useRecordPanel(MISSION);
<ListPage … row={(m, clock) => <MissionRow key={m.slug} {...clock} {...mission.link(m.slug)} />} record={mission.record} panel={mission.panel} />

// The same sections at an address of their own. A server page can't pass functions, so this stands in the client file beside MISSION:
export const MissionPage = ({ slug, view }: { slug: string; view: Loading<Mission> }) =>
  <RecordPage kind={MISSION} id={slug} view={view} trail={(m) => [{ href: "/missions", label: "Missions" }, …]} />;
// app/missions/[slug]/page.tsx
const slug = idOf((await params).slug); // Next hands "%20" over as it stands
return <MissionPage slug={slug} view={loadMission(slug)} />;
```

- **The kit does the rest:** the address and Back, the open row, ↑/↓ (which replace the history entry), focus and scroll,
  and loading, missing, failed and partly read. The record is read again whenever its list is.
- **A change** goes through `useChange()`: `await change(() => moveMission(…))`. Afterwards the record, its row and the
  counts are read again, also after a failure and when somebody has moved on meanwhile; a failure is then a toast. What takes the record
  away closes it with `useContext(RecordContext).leave()`, on its own page to the list. A title that can be
  edited is the kind's `rename`, decided for each record: `(task) => (task.owner === "me" ? (title, before) => … : undefined)`; `before`
  is the title that stood there when the editing began, for the route to refuse when it is another one by now.
- **While the dashboard is away the page stays**, with what was typed: Next would load the whole page anew and end on the browser's own error.
  So a change is never followed by `router.refresh()` itself. Outside of `useChange()` it is `refreshWhenBack(router)` (`components/page/use-refresh.ts`),
  which asks for the dashboard first and reads the page again as soon as it answers. A new version of the dashboard loads the whole page, so that waits
  while a form holds typed text (`useLeaveGuard()`). `refreshWhenBack(router, true)` is for a press of Refresh: there the browser asks.
- **A control in the header**, such as a status that is a button, is what `header` returns as `status`: a component of its own,
  so that it can call `useChange()`.
- **On a page that is no list** the record lies over it, on a phone it is the page: `const task = useRecordPanel(TASK, { form: "sheet" })`,
  `task.go(id)` to open it and `{task.panel}` anywhere in the page's first element (`app/page-kit-record/over`).
- **The footer** stays in view: `<RecordFooter>` in a section puts a decision or Delete there. A `<DraftBar>` goes there by itself.
- **A form** is `const { values, set, save, bar } = useDraft(stored, names, (changed, from) => …)` with a `<DraftBar bar={bar} />`: `stored` is
  what was read, `names` what the bar calls each field, `changed` only the fields that were changed. **Every page passes `from`
  on**, which is what stood in those fields when somebody began to type, and its route refuses when something else stands there by now
  (`if_updated` for a task, `expected` elsewhere). Without that a save replaces what another window or an agent wrote, and nobody sees it.
- `useDraft(…, { keep: "task:T-0004" })` keeps what is typed in the browser until it is saved or discarded, for what is long to type. Leaving
  then asks nothing.
- What is typed stays through every reading, a failed save and a record that is gone, a field that was
  changed elsewhere is named before it is replaced, and leaving asks first: a link, Back, another record, a key, closing the
  window. Such a question is `askDiscard()` (`components/shell/AppDialog.tsx`): **Keep editing** is its main button. A text that is kept by
  its record (`useTyped` in `lib/typed-text.ts`), such as the note of a decision, needs no question; `useKeptText` keeps another build from being loaded while it stands in the page. Code that navigates by itself calls `leave(() => router.push(…))` (`components/shell/leave-guard.ts`).
- **The trash**: a loader that finds the record there returns `{ trashed: title }`, and the kind's `restore(id)` takes it out again.
- **What the kit decides for every page:** the toolbar and a group's header count what is found, drawn already or not (a `count` that
  `groups.head` returns only says that there is one); beside an open record the toolbar stays in view; Enter on a row leads to the title
  of its record, Escape back to the row. A page gives the times in its rows `exact="row"`, and leaves out a button that can do nothing now.
  Groups that are for information only can be folded at first (`groups.folded`, with `keep`); a search or a filter opens them.
  A filter named `project` shows the names of the projects beside their keys. The `title` (or `name`) of the open row is what the browser's tab says, also after a new reading and for a row that the filters leave out; a record panel says the title of its `header`. The page needs a `<RecordTitle />`.
  A link with a value that a filter doesn't have finds nothing, and the list says which.
- **What waits and who works** is `const ties = useTies()`: `<TiesNote ties={ties} asOf={asOf} sources={[…]} />` in the page's `notes` (it names a source that
  can't be read only when it is one of `sources`: those that can belong to a record of this page), `ties.now` in its
  rows, and `TiesContext` for the record. It is read after the page, with every reading of it and once a minute.
- **Links to other records** are `<LinkedRecords links={[{ what: "Project", label, href }]} />`, the last section.
- **A tab** inside a page replaces the history entry (`PageTabs`), so Back leaves the page. The tabs of a project don't: each is a page of its own.
- **A toast** is `toast("Archived")` from `components/shell/ToastHost.tsx`, on any page.

`app/page-kit-record` is the example, with made-up records, and `e2e/lib/record.mjs` has the checks that the
browser test of every such page runs.

### Roadmaps `/roadmaps`, `/roadmaps/<slug>`

The list (frame `0061`, `components/roadmaps/RoadmapsList.tsx`) is built with the page kit
(`components/page/`). Its search, status (Active first) and project are in the address (`q`,
`status`, `project`). A row is one link: the project's key, the title, the steps (done of total, a
bar by status), the streams, a warning when steps disagree with their tasks, when it was updated
and the status. The project's column and filter appear once a roadmap has a project. The list
reads again by itself when a roadmap file changes, and names a roadmap whose file or folder can't be read.

What waits on you is not on the list: a roadmap's own page
shows all of its own. It is owner actions plus open questions asked by the roadmap's
tasks, counted once (`tallyWaiting` in `@dodd/roadmaps/waiting`) for each stream card ("1
decision for you") and the brief; a question belongs to the first stream whose step uses its
task. In the brief a complete or archived roadmap's leftovers do not count (`countsAsWaiting`);
its own page still shows them.

A roadmap's own page (frame `0055`, `components/roadmaps/RoadmapPage.tsx`) says where the plan stands, stream by stream,
and writes nothing of the workspace. The header has the state, the percent done, a "Drifting" warning when steps disagree with
their tasks (press it for what it means) and, with more than one stream, a card per stream that opens it. The toolbar searches
steps and shows Open (the default), Done or All; both are in the address, as is the open task (`?task=`). Each stream is a fold,
open while it has open steps, with its count, its progress and its mission; a finished one is folded. A step is one row: its
state, title, task key, pull requests, how late it is, or "Decide in Review" when a question waits for you. A row with a task
opens it over the page, in the panel of the Tasks page; a step without a task is no link. A dropped step is in no count and shows only under All. `j`/`k`
step through the rows, `#stream-<id>` and `#phase-<stream>-<phase>` open the stream they point into, and the page reads again
by itself when a roadmap file changes. A stream, task or section that can't be read is named where it would stand, and the rest
stays. An unknown roadmap answers 404.

Owner actions are not on this page: they are in Review ("Owner actions of roadmaps"), where questions are answered too.

Opening a roadmap only reads. A step's GitHub pull request links show the cached state from two files,
`.dodd/cache/roadmap-prs.json` and the Inbound GitHub result, read by one reader (`@dodd/roadmaps/pr-states`): the newer
wins, and merged stays merged. A state older than a day says so. The header says how long ago it was checked, or that it was
not. Its **Refresh** button asks `gh` (`POST /api/roadmaps/pr-status`, 25 pull requests a press, longest ago first, and it
says how many are left; a merged one is not asked again) and says so when `gh` is missing, offline or refused. Nothing
refreshes them on a timer.

### Tasks `/tasks`

The list (`components/tasks/TasksList.tsx`, frames 0035 and 0036) is built with the page kit: one toolbar row, the
tasks in groups, and the open task beside them (`?task=`): a panel above 1240px, a sheet over the page below that, the
whole screen with Back on a phone. The line beside the title says how many tasks are overdue, due today and due this
week (on a phone and a small tablet only the first two), and each number opens exactly those tasks.

A row shows the key, the title, the owner, when it is due, its priority and its status. A task that is not started and
past its day says **Overdue**; one that waits keeps saying Waiting. A finished task has no date. A task file that can't be
read is a row of its own before all others ("File can't be read", with its path). Nobody knows its project, owner or
status, so no filter counts it: where one is set, a line above the rows names the file instead.

The groups are by project; **More** in the toolbar groups by status, priority or owner, or not at all, and leads to
Task settings. A header gives all open tasks of its group and how many of the group are done, also while a filter hides
some of them. Which groups are closed is kept in the browser; a link to a task in a closed one opens it. 50 rows are
drawn at first, then Show more.

With a task open, ↑ and ↓ (from a row) and j and k (from anywhere but a field, while single-key shortcuts are on) go to
the next or previous task and replace the address. Without one, they move the focus only. When the open task leaves the
list by itself, for example because it was set to Done under "Open", j and k go on from where it stood.

**Create task** (`components/tasks/create/`, also in the palette and at `/tasks?create=1`) is a dialog, on a phone at the lower edge, with what a new
task needs; Do it on, Estimate, Waiting on, Jira and the links of the work are set in its panel. The owner is always you: agents make their own
tasks. Status is the first open one, project the one the list is filtered by, else the default project of the task settings. A task without a
project is written under that default one, so while there is one the field can't be left empty. Missions and the roadmap steps that are still to do and have no task yet are read when it opens
(`GET /api/tasks/links`); when that fails, the task can still be made. What is typed stays in this browser until the task is made or the form
is cancelled, also after a refusal, which says at each field what is wrong. The new task opens beside the list, or, where somebody went on to
another page meanwhile, is offered by the message.

**Board** (`?view=board`) draws the same found tasks as a column per status in the task settings (closed ones show the
last 14 days). Drag a card to change its status; with `?group=`, each group is a lane, and dragging a card to another
lane moves it to that project, priority or owner. The columns are at least 200px wide; when they do not fit, an edge
fade and a line of text under the board say it scrolls sideways.

**Work scopes.** One module, `@dodd/tasks/selectors` (`packages/tasks/src/selectors.ts`), says which tasks
each displayed count stands for. A scope is a rule over one task and today's date, never over what another list
took, so the number, the Tasks list its link opens, the brief's group and the MCP `task_list` `scope` are the
same records. A task in two scopes counts in both. "Today" is the workspace's date, on the machine that holds
the workspace: Overview computes with it and Tasks receives it from the server, so a browser in another time
zone sees the same overdue and due-today records on both pages. The root layout also hands the browser that
machine's time zone (`components/shell/WorkspaceClock.tsx`, `lib/zone-time.ts`): a task, Inbox
capture times and the Sessions day groups all use it.

| Scope | Records |
| --- | --- |
| `open` | Every task not in the closed category. |
| `overdue` | Open, due before today, including waiting and blocked. |
| `overdue-workable` | The same without waiting and blocked. |
| `due-today` | Open, due today. |
| `due-week` | Open, due from today to 7 days ahead, without waiting and blocked. |
| `in-progress` | Every task in the active category, late or due today included. |
| `waiting`, `blocked` | Open tasks in that category. |
| `planned` | Any open task (started, waiting or blocked included) planned for today or earlier. |
| `ready` | Owner AI, open category, with a `## Brief`. |
| `overdue-ready` | Overdue and ready. |

Open tasks per project (the project table on Tasks, Settings, the brief's "Open by project" line) count the
`open` scope; the table's link is `scopeHref("open", { project })`, and its tooltip gives the total with finished tasks.
A project's count, its filter, its group lane and MCP `task_list` `project` go through one resolver
(`projectResolver` in `packages/tasks/src/settings.ts`, `projectKeyOfChoices` in the browser): a label a
registered project claims as its name or an alias (a former key such as `OLDAPP` under `APP`) counts and
lists under that project's key. A label whose project identity is broken (an invalid manifest), or that
matches more than one project, stays as stored. Tasks with no project are their own row ("(no project)" in
the brief) with their own parameter, `?project=none` (MCP `unfiled: true`).

URL parameters (`lib/pages/task-fields.ts`; what is at its first value is left out):

| Parameter | Values |
| --- | --- |
| `view` | `list` (first), `board` |
| `group` | `project` (first), `status`, `priority`, `owner`, `none` |
| `project` | one or more keys, comma separated, aliases included; `none` for tasks without a project |
| `owner` | `me`, `agent` |
| `status` | `open` (first), `closed` (every closed status), `all`, or one or more status ids |
| `sort` | `due` (first; the projects then stand by their earliest date), `priority`, `updated`, `created`, `title` |
| `q` | words in the id, key, title, project, labels or notes |
| `task` | the open task |
| `due` | `overdue`, `today`, `week` (today to 7 days ahead), `none` |
| `closed` | `7d`, `14d`, `30d`: closed in the last days, with `status=closed` |
| `label` | one label |
| `only` | `ready` (has a `## Brief` for an agent), `planned` (planned for today or earlier) |

`due`, `closed`, `label` and `only` have no control: a link sets them, and the page shows each as a chip that takes it
away. Addresses from before (`scope=`, `show=`, `unfiled=1`, `view=today`, `view=week`, `owner=ai`) lead to these, with
the workspace's own statuses (`lib/old-addresses.ts`), and the list shows as many tasks as the count beside the link says.

**An open task** (`components/tasks/task/`, read by `lib/pages/task.ts`) is the same beside the list and on its own page, `/tasks/<id>`:
the title and the properties under it, notes and brief, checklist, linked records, sessions, comments, references and details.

- **The owner's task** is changed in place. The title, a property and a tick of the checklist save at once; Edit opens a form with the notes
  and, under More fields, the smaller ones (labels, do it on, estimate, waiting on, Jira, repository, branch, worktree, pull request, links,
  files), with one Save. What is typed there or into a comment stays in this browser until it is sent or discarded, so another task, Back
  and a reload don't lose it. If the task becomes an agent's meanwhile, the panel shows the text as "Typed and not saved", to copy or
  discard; with something unsaved it can't be given to an agent here.
- **Changes** (`change-task.ts`) go out one after another, each over the version that the one before left. When somebody else has changed
  the task meanwhile, a change of another field stands beside theirs; the same field is not replaced, and the panel says so.
- **An agent's task** can only be read, here and on the board; `PATCH` and `DELETE` refuse it with 403. Comments are open on every
  task. Giving a task to an agent asks first, as only agents can change it then.
- **Delete** moves it to the trash, with Undo in the toast. The address of a task in the trash offers Restore from trash, as does
  a panel whose task went there while it was open.
- The checklist is the task-list items in the notes. The shown notes leave it out when all of it stands in one place and
  no item has a link or code in it.
- Missing, damaged and unreadable are told apart for every source: comments, roadmaps, missions, working agents, settings, the file itself.

A roadmap opens the task of a step in the same panel, as a sheet over its page (on a phone it is the page), with `?task=` in its address.

**References** are files and folders on this machine the task is about. "Add files or folders" opens the path picker: places to start from (the workspace,
the org folder around it, the repos beside the org folder, the core), a folder's
sub-folders and files to open or tick (several at once, files and folders mixed),
"Pick this folder", and a field to paste a path. It opens in the task's project's
working directory. A browser's own file dialog never tells a page where a file is, so the
picker browses through the dashboard (`POST /api/fs`, names only; no file is read
or uploaded). It only lists the workspace, the org folder, the core, the workspace's
Claude memory folder, git repositories directly beside the org folder and any folder
in `DODD_FS_ROOTS`; any other folder, a `..` that leaves them and a link or junction
that leads out all answer 403 (S-24: through a remote gateway the picker used to list
every folder on the PC). A path is first checked as written against those places and only then
followed through links, so a path that reaches them only through a link from outside them also
answers 403. A network (UNC) or device path (`\\server\share`, `\\?\`, `\\.\`) answers 403 too,
and so does a path through a link whose target is one: the dashboard never asks the file system
about it, so a request cannot make the PC open a network connection. Folder names are compared
as written on disk, so a name that only folds onto a root's name (a Unicode case variant) is a
different folder and answers 403. Each reference shows whether it is a folder, a file, missing
or outside those places (not looked at) now, with a copy button.

### Task settings `/tasks/settings`

The Settings button on the Tasks page. The heading is the shared page heading, with a trail to
Tasks. It edits `content/tasks/settings.yaml`
(`docs/tasks-and-mcp.md`): projects (name, description, content folder, color, working
directory and other directories, with the path picker; the key of
a saved project is fixed; a project its `project.yaml` registers is read-only here, with a
link to its project Settings tab, where the manifest is edited), the default project ("New tasks that name no project
go to"), statuses (label, category, on the board, order) and
priorities (label, color, order). Changes are a draft until Save. Removing one
that tasks use asks where those tasks go. The Trash section lists deleted tasks
and brain-dump notes, each with Restore.

**Task detail.**
- A task opens in **read mode**: the title, status, priority, project, due date,
  the notes rendered as markdown, the links, and the comments. **Edit** switches
  to the form; **Done** saves the field being typed in and any unsaved notes,
  waits for saves still out, and goes back in one press. It stays in the form
  when a save it waited for failed, a text field holds an edit that did not save
  (focus goes to that field), the title is empty or the notes are in conflict.
  A task with an unsent notes draft opens in the form.
- Links in read mode: a URL (a PR, a Jira issue, `pr`) opens in a new tab with a
  short label (`widgets#12`, `ABC-123`). A path on this machine (a reference,
  `repo`, `worktree`, a `[label](path)` in the notes) shows its last two segments,
  with the whole path as the tooltip; a click copies the path and says "Copied".
  A `[[wiki-link]]` shows as a wiki-link.
- The **Work** section shows `repo`, `branch`, `worktree`, `pr` and `worker` when
  the task has them (docs/tasks-and-mcp.md); the form edits the first four.
- In the form, every field saves on change, with a version check. If the task changed
  elsewhere, you get the current version and a message instead of an overwrite.
  A text field saves on blur, and only when you edited it: typing in one field is
  never reset by another field's save, and a field you only tab through follows
  the saved value. An edit that did not save (an invalid value, a lost
  connection, a change saved elsewhere meanwhile) stays in its field, marked "Not
  saved" with the reason, until it saves or Escape puts back the saved value;
  leaving the field again retries it. A field the form stops showing (Waiting on,
  once the status is no longer waiting) drops its unsaved edit and says so. A
  single field is last writer wins: after a change saved elsewhere, leaving your
  edited field again saves your value over it. An empty title is refused with a
  message and "Put back" (or Escape) restores the saved one.
- Due and "Do it on" use the date picker (Clear and Today are in it).
- Checklist boxes (`- [ ]`) in the notes toggle and save at once.
- Notes save on blur, Ctrl S or "Save notes". Unsaved notes survive a reload as a
  local draft, together with the saved notes they were typed over. Text typed
  while a save is out stays unsaved until it is saved too. If the notes were
  changed elsewhere while you had a draft (also while the tab was closed), nothing saves
  until you choose **Keep mine** (your draft replaces them) or **Take theirs**
  (your draft is dropped); "Show the saved notes" shows the other version. A
  draft that already matches the saved notes (its save landed but the reply was
  lost) is no conflict: it is dropped, and the task opens in read mode.
- An AI task with a `## Brief` section gets "Copy launch command".
- Comments: yours are marked "me"; ones from the MCP server or the API carry the
  agent's name.

### Library `/library`

The Library lists every document of the workspace on the page kit, **what changed last first**: one row per document with
its type, title, project and how long ago its file changed. A session without a project of its own shows that of its
mission. A dot marks a report that was not read. Marking a report read does not count as a change, so the row stays
where it is. `q`, the filters, `sort` and `item`, the open document, are in the address. The list reads again by itself
when a document changes (`GET /api/library/events`), and no document opens by itself. The sections are the Knowledge
destination's tabs (Library, Lessons, Proposals, Health); Dodd's own install is System > Versions and updates.

- **Search** matches every word, in the title, path, type, project and tags, and the whole search in the text of the
  documents, which the server looks up. It understands `kind:`, `status:`, `tag:` and `job:`. While it looks, the page
  says so, and not that nothing matches. When the texts can't be searched, an alert says so and the rest is still searched.
- **Filters:** Type, Project and Updated. The links above the rows are ready-made ones with their numbers: Unread
  reports, Active missions (as `missions-active` in `views.yaml` defines them) and Last 7 days. `status`, `job` and
  `tag` have no control: a link sets them, and a button takes them away. A value that no document has (`?project=GONE`)
  shows an empty list, never all of them. That holds for the choices from the data on every list page.
- **Mark all read** marks the unread reports among the rows that are drawn. It asks first, with that number, and says how
  many more are under Show more, also when all of them are.
- **What can't be read** is named above the rows, without a path of this PC, and the rest stays. A document with a
  damaged header is listed by its name and place. Retry looks at the files again (`POST /api/library/events`).
- **The open document** (`?item=<id>`) stands beside the list above 1240px, in a sheet below that, and on a full page
  with Back on a phone. Opening it writes nothing. It is read again in place when its file changes. A link to one that
  was moved or deleted says that it no longer exists; one in a folder that can't be read says that instead.
- **Old addresses:** `?view=` and `?kind=` become the filters that show the same. A view that no filter can say, such as
  Today or Stale watch, shows everything and says so. `?layout=feed` is the list itself.

**The document** has these tools: a status picker for missions (it edits the `status:` frontmatter in place); Copy path;
Mark read for reports (or `m`); Process, Edit and Delete for the notes that wait in the Inbox.

Its details fold holds properties, links out and linked from. Hovering a `[[wiki-link]]` shows a preview. A broken link
offers to create the missing item.
A `[[name]]` matches an item's path, slug, file name, title, session or mission
folder, or one of its frontmatter `aliases:`. When several items match, the one
whose own slug, file name or title it is wins, then one that lists it as an alias,
then the most recently changed.
- **Sources:** an item with `sources:` in its frontmatter shows them, each opening
  its item. One that is missing, out of range or changed since it was cited is
  marked ([lessons.md](lessons.md), "Source citations").
- **Cited by:** the lessons and vault items whose `sources:` cite this item.

**Kept across starts.** What the lists need of each document (its header, first
heading and first paragraph) is kept in `.dodd/cache/kept/documents-<port>.json`, so
the first page after a start opens only the documents that changed. Every file's
dates, size and file number are still read at every start: an entry is used only
while they are those taken before the read that made it. A file changed less than
2 seconds before it was read, an unreadable file, a broken header and a file with
no change date are not kept. A header and heading are written out only up to set
limits, and so is the kept file.
The whole kept file is ignored when anything about it is in doubt: another core
version, build or schema number, another workspace, a cut-off or unreadable file,
(on macOS and Linux) another user's or one others may write, or one written after
the current time. It is written in one step, after the dashboard answers and at most
once a minute, and a start reads the documents ahead in small portions between
requests. What was deleted leaves it at the next change the dashboard sees, or within
an hour. Another port's file or temporary file with no write for 7 days is removed.
After three failed saves in a row the kept file is removed if it can be, and nothing
more is saved until the next start. `next dev` keeps nothing. Delete the file at any
time. Windows says when a file system has no change date (FAT, exFAT); macOS and
Linux give the modification date for it, and some network mounts (sshfs, for example)
have no real change date either, so there a file replaced by one of the same size and
date is not seen until it changes again. The number beside Review is not kept.

**The inbox editor** edits a brain-dump note: its file name, title, properties,
content and links.
- What you type is kept in this browser until you save or discard it: also when the list or the note changes, at another
  window width, on another page, after a reload, and when the note is gone. Opening another document, closing this one
  and Cancel ask before they discard it.
- What you type while a save is on its way stays in the form, marked as not saved yet, and a property that is filled in
  but not added is saved, too.
- When the note changed on the disk meanwhile, Save writes nothing and moves your text onto the newer version. Where both
  changed the same part it shows the newer one, and Save waits: only "Replace it with mine" puts your text in its place.
- Renaming the file rewrites every `[[link]]` to it in other documents.
- "Link from…" writes a link into another document, after you confirm.

`/library?view=inbox` redirects to [Inbox](#inbox-inbox), keeping `?item=` when it is an inbox note.

**Health** (`/library/health`) shows what is structurally wrong and who fixes it. It writes nothing. Its rows stand in
three groups that open and close: **Needs you**, **Agents can fix** and **For information**. A row is one check that
found something, with how many things it found and how serious it is; a check that finds nothing has no row, and with
nothing at all the page says "Nothing is wrong". A row opens its check in the panel (`?problem=<check>`): what it means,
who fixes it and how, and the affected items (at most 200, the oldest first), each a link to where it is read or
repaired.

| Group | Checks (`?problem=`) |
| --- | --- |
| Needs you | Reports unread for more than 7 days (`reports-unread`), lessons not verified for 90 days (`lessons-unverified`) |
| Agents can fix | Broken wiki-links (`wiki-links`) and links between files (`file-links`), missions without a valid status (`mission-status`), session logs missing or incomplete (`session-logs`), vault sources that don't resolve (`vault-sources`), lesson problems (`lessons`), inbox notes older than 14 days (`inbox-old`), roadmap problems (`roadmaps`), project files that can't be read (`project-files`) |
| For information | Known issues open but unseen for 90 days (`known-issues`), what loads into every session (`loaded-size`: a missing import, outside imports that aren't approved, `MEMORY.md` over its load limit), activation not delivered (`activation`) |

A check that could not run stays in its group with "–" and "Could not run". The group's number counts it as a row, and the
header says how many could not run. One that read only a part says "May be incomplete" and "at least 3". The alert above the rows names what could not be read, with the checks it
concerns. While the page is open it follows what changes in `content/` (`GET /api/health/events`), the open check too. A
change elsewhere, such as in `CLAUDE.md`, shows on Retry, when a check is opened or closed, or when the page is opened.

`/library/next` and `?tab=next` lead to [Tasks](#tasks-tasks), `/library/knowledge` and `?tab=knowledge` to Health and
`?tab=install` to System > Versions and updates. The list of open next steps and the Repair button of a broken link are gone: a step that
is to be done is a task, and an agent repairs a link when you ask.

The monthly `maintenance-review` report covers the checks of sessions and lessons too: session logs, vault sources,
lesson problems, lessons not verified, known issues and what loads into every session ([lessons.md](lessons.md),
"Knowledge health"). The other checks are only here.

`GET /api/health/problem?id=` answers with one check for the panel. `GET /api/health/content` lists all of them as Needs
you, Agents can fix, For information or Passing, with each one's items and their addresses. Relative links between
Markdown files count as broken when they lead to a missing file, to one spelled with other upper and lower case, or to a
missing heading. Links in code or comments, `_template` and `node_modules` folders, `evidence/` folders
(copies of outside material), report files the content rules leave out and links that lead out of the workspace are not
checked (no file call follows those); snapshot copies such as `*.before.md` are. The dashboard does this check in short
pieces, so other pages are answered meanwhile. `doctor.mjs` warns with the same number of broken links.

A check is passing only when everything it depends on was read. A content folder that can't be read, lessons that were
never approved (or a damaged approval) and a damaged activation state give `count: null`; a single file that can't be
read, has damaged front matter or is over 2 MB (links only) keeps its check from passing while the items found stay.
`unread` names each with the reason and the checks it concerns (`checks`). The same holds for lessons that aren't
approved yet, a damaged `content.yaml` (mission statuses) and the skill folders, project files, `MEMORY.md` and known
issues behind the other checks. A file that isn't there is no fault.

**Lessons** (`/library/lessons`) lists on the page kit what the agents have learned and whether it works, in groups:
*Waiting for approval* (no session gets it yet), *Recurring* (its problem came back since it was last made stronger),
*Working*, *Never used* (no session ever got it) and *Not in use* (superseded or retired). A row has the lesson's id and
title, how it is delivered, its deliveries in 14 days, its recurrences, and when a session last got it. `q`, `status`
(`waiting`, `recurring`, `working`, `unused`, `inactive`), `category` and `lesson`, the open one, are in the address.
- **The open lesson** stands beside the list above 1240px, in a sheet below that, and on a full page with Back on a
  phone: its summary and the text of its file, how sessions get it, its numbers with every recurrence (the newest first, each a
  link to the session log that names it), why it should be made stronger, and its file and `sources:`, each with a button that
  copies the path from the workspace's folder. **Mark verified** sets `last_verified` to today. **Give it to every session**
  (rung 4) and **Ask before matching tool calls** (rung 5) apply a proposed escalation: each asks first, and is approved at
  once. While a change of the lesson waits for approval, a line with **Review** says so in its place. No button is there while
  the lesson's file is missing, not valid or can't be read. `GET /api/lesson?id=` answers with one lesson for the panel.
- **What can't be read** is named above the rows: a lesson file that is not valid, the log of the deliveries
  (`.dodd/lessons/fired.jsonl`) or the queue. The numbers that come from it are "–", and the lesson's state is "Unknown".
  While lessons are paused, a line says so and every lesson waits for approval. Opening the page writes nothing.
- **What waits** is decided in Review and only linked above the list, with its number: the lesson candidates
  (`/review?kind=candidate`) and the changes of lessons (`/review?kind=lesson`). A single one opens at once. The old
  addresses of the queue (`?tab=queue`, `?candidate=<id>`) lead there. A candidate isn't edited on the page any more: Accept writes
  its own wording, "Ask for changes" sends a note, and `lessons.mjs accept` takes other texts (`--use-suggestion`: the advised ones).
- **What the last intake could not read** is named above the list, file by file, with the reason
  ([lessons.md](lessons.md), "The queue").
- **Lesson approval** moved to Review in v0.53 (Q84): `/review/lessons` (frames 0161 and
  0129); `/library/lessons?tab=pending` redirects there, and a line above the Lessons list links there. The waiting changes are a narrow
  list; the selected one (`?lesson=<id>`, else the first) sits beside it (on a phone it opens on
  its own, with Back), with the approved and proposed value of every changed field (a new
  lesson says "No approved version" once and lists each field with its proposed value), the
  evidence (the `sources:` of the lesson file the digest covers; for a removal, of the
  last approved lesson), how sessions get it now and after approval (beside the comparison when
  the pane is wider than 960px, else below it; Advisory,
  Always, Guard: asks or refuses, Removed, or Not delivered), both digests in full, a checkbox, the line "Applies on
  this machine." and **Approve change** or **Approve removal**. The action
  block stays in reach at the foot of the window. Sessions use the last approved
  version until then. `POST /api/lessons/<id>` with `action: "approve"` accepts
  only a same-origin request from this page (403 otherwise; 409 when the lesson
  changed since the page loaded). **Accept** on a candidate approves the
  new lesson in the same request. With no approval state on this machine
  (or a damaged one) no lesson is injected, and the tab offers **Approve current
  lessons**: the set it approves, as committed at git HEAD (`POST /api/lessons`
  with `action: "approve-current"` and the digests shown, same-origin only).

See [lessons.md](lessons.md).

**Proposals** (`/library/proposals`) holds the improvement ideas sessions wrote
down, queued by the proposals-intake job. Ideas raised in more sessions come
first; `?layer=` and `?suggested=<action>` filter them. Each card shows the
source session and every other session that raised it (copy the full path, or show
it in Explorer), the idea's `detail`, and a suggestion when `dodd:improve` left one,
with **Apply**. For each one, edit the title and summary, then:
- **Preview GitHub issue** shows the destination, draft and leak scan result.
  **Create issue** posts the draft after confirmation.
- **Make a task;**
- **To lessons:** sends it to the lesson queue;
- **Merge** it into another idea, or **Reject** it;
- **Done:** it is already built; the note says where (a PR, a release, a file).

Ideas sent to an issue or a task stay under **Sent to an issue or a task** until
they are marked Done.

See [shipping.md](shipping.md), "Ideas from sessions".

### Inbox `/inbox`

Work > Inbox lists the captured notes on the page kit, **newest captured first** (a note with no `captured` date counts
by its file time): one row per note with its first line, how long ago it was captured and its source. **Capture** is a
note from your own capture fields and the widget, **Agent** one from an agent that names itself or its session; a note
that names no source has no tag. `status` (Waiting first, then Processed and Archived), `q` (every word, in the title or
the text) and `note`, the open one, are in the address. The list reads again by itself when a note is captured,
processed, archived or deleted (`GET /api/inbox/events`), and no note opens by itself.

- **What is listed:** the notes in `content/inbox/`, and the ones in `inbox/triaged/`: *processed* became one or more
  tasks or an item of another kind, *archived* became nothing. A note that was filed as another kind before 0.66 has no
  file any more and is in no list.
- **A note that can't be read** (a hand-written title with an unquoted colon, say) is named above the rows with the
  reason; the others still show. An Inbox that can't be read at all is an error with **Retry**, never an empty list.
- **The open note** (`?note=<id>`) stands beside the list above 1240px, in a sheet below that, and on a full page with
  Back on a phone. Its address stays the same after it was processed or archived. A link to a note that has no file any
  more says so, one to a note in the trash offers **Restore from trash**, and one to a note
  that can't be read says why. Opening a note changes nothing.
- **What you type** about a note (its text, the title of the task, the reason) stays in this browser until it is sent or
  thrown away: also when another note is open, the list changes, the window gets another width, or the page is loaded
  again. A later note with the same name never gets it. When the note itself is gone, the text can still be copied.
- **Note** shows the text; **Edit** changes it, with one Save, and pressing the title changes that (`PATCH
  /api/inbox/note`). Where somebody else changed the same thing meanwhile, nothing is replaced unseen. While the text is
  not saved, Create and Archive wait.
- **Process** makes a task (**Title** and **Project**) or another kind of item (its domain and file name). **Preview**
  shows what would be made; nothing is written before **Create** (`POST /api/inbox/triage`, `POST /api/items/move-inbox`).
  The panel then says what was made, with a link to it. Pressing it in a second tab returns the task the note already
  became and creates nothing more. Another kind of item gets the title, the text and the properties of the note, and the
  note itself stays under *processed*. Where it can't be taken out of the Inbox, because another program holds the file,
  say, a message says so, and Create task can be pressed again without making a second one. **Process** at a note in the
  Library leads here, too.
- **Archive** moves the note to `inbox/triaged/`, with a reason if you give one (`POST /api/inbox/archive`). **Undo** in the
  message takes it back, and so does **Move back to the Inbox** at the archived note, on any later day (`POST
  /api/inbox/restore`).
- **Delete** asks first, then moves a waiting or an archived note to the trash. **Undo** in the message takes it back; so
  does Tasks, Settings, Trash. A processed note is the record of what it became and can't be deleted here.

The number at the tab Inbox says how many notes wait.

`/library?view=inbox` redirects here, keeping `?item=` when it is an inbox note. The page is a Work tab (id `inbox` in
`display.pages`).

### Inbound `/inbound`

One tab per source declared by modules (`contributes.inbound` with
`page: inbound`). The core has four:

| Tab | Grouping | Notes |
| --- | --- | --- |
| GitHub | by repository | Searches with `gh`. "Awaiting my review" is only reviews requested from you personally (`user-review-requested:@me`); one asked of a team you belong to is not listed or counted. "My PRs" is your open pull requests. Every pull request row shows its CI (passing, failing, running or no checks), draft and review decision, open review threads and comment count (one GraphQL search per list; threads count the first 100 on a PR). Filters: awaiting my review, my PRs, needs work (failing CI, open threads or changes requested), issues. |
| Jira | by project | Read from `.dodd/cache/inbound/`. |
| Slack | by day | Read from `.dodd/cache/inbound/`. |
| Calendar | by day | Shows your RSVP. |

The page uses the shared page frame: the heading with one line of counts (active
records and owner decisions across every source), the sources as tabs with their
counts, then a toolbar and the register. The sources are one joined control (a tab per source with its count), with how fresh the open
source is at its right ("Fetched 4m ago"; amber when it is old or its job is off). A source that failed
or is partial, and a source that did not load, is named in one line under the control; the open source's own
failure replaces its register with an error block. The toolbar has a search box (it filters the
open source's titles and keys), the source's own filters (one joined control with counts) and an **Archived** switch.
Each row has **Details**, which opens the record in the inspector beside the register
(a sheet at 1240px and under, a full page with Back on a phone), and **Archive in Dodd** (labelled on a
phone too). On a phone each row is a card with its title in full.

Archiving a row means it is done in Dodd; it changes nothing at the source. A notice above the
register confirms "Archived in Dodd · source unchanged" and offers **Undo**, which writes back
the archive entry the row had before (a row that had returned is marked Returned again). It returns if the item gets new activity, and for
three days after that the row is marked **Returned** (a banner above the register counts them and **Show them** lists only those).
The archive lives in `.dodd/inbound/archive.json`. Where the row asked for a decision, its
entry also records what it asked (`decision`: the label, the title and the source's name),
read from the source when the row is archived; the Review history uses it. A routine row is
recorded as `null`, one the source couldn't send as `"unknown"`. An entry keeps the one it
replaced (up to three back), so Undo brings it back as it was. A file that can't be read is
never written over: archiving is refused until it is repaired or moved away. A row whose
source marked it as an owner decision shows **Owner decision**; it is the same record as the item in Review.
Its inspector links to Review and warns that archiving it here removes it from Inbound and Review
until it is restored or shows new activity, without resolving the decision; the archive notice
says so again, and Undo puts it back in both.
Opening a record never writes anything. There is no read or unread state and no
content digest: Inbound shows what the source reports now.

**Promote to task** (a call only: the page has no button for it yet) makes one task
from one item of those `GET /api/inbound` lists (a source of Pulse or of a pack's own page answers 404):
`POST /api/inbound/promote`. Each row of the read then names it in `task`
(`{id, key, title, status, href}`, else `null`). The task's `source` (`inbound:<source>:<key>`, or
`inbound:<source>#<sha256 of the key's UTF-16 bytes>` when the key doesn't fit) is the only record, so a
task moved to another project or finished stays the item's, and one in the trash doesn't count. The title
is the item's in one line, at most 200 characters; the notes quote the item's text as text of others, at
most 2000 characters; characters nobody can see are taken out of both. Its address goes into `links` when
it is http or https without a sign-in; a longer one than a link holds goes into the notes, and one over
2000 characters is left out, which the notes say. Nothing is sent to, or changed at, the source. When the
tasks or a task file can't be read, the read says so in `tasksUnread` (a `null` may then be wrong), and
nothing is made until the file is repaired if it may be this item's task. Nothing is made either when the
item's project isn't found while a project file can't be read.

Each tab shows how fresh its data is, or why it is missing; a failed or missing
source uses the state kit's error and partial blocks.

### Sessions `/sessions`

Activity's Sessions tab (frame 0171): the top bar's context line counts the sessions
and the untracked ones; one tools row holds the search, the project, the kinds (All,
Interactive, Scheduled, Untracked) and the agent switch (Claude Code, Codex), the last
two as joined controls with counts. A strip says how many sessions of the last 7 days
no task or session log records, with Show them. The sessions are one register with a
header row (session, project, kind, model, started, length, cost, tracking):
interactive sessions grouped by the day they started, on the workspace's clock ("Today · 15 Dec",
"Yesterday · 14 Dec", a weekday and date within the week, then the month; a session resumed today stays
under the day it started), then the scheduled runs grouped by job with their cost; each row names the session id and, with several transcript folders, the folder.
On a phone each is a stacked row. The agent switch shows the number of visible sessions.
**Filters** opens the project and kind controls. When every visible session is untracked,
the count in the header replaces the notice. A list that cannot be read, is still loading, or is
empty uses the state kit's error, loading and empty blocks. The detail of a session
opens in the shared Inspector: beside the list above 1240px, a sheet below that, and a
full page with Back on a phone. Escape closes it.

One tab per agent harness that has at least one session on this machine. A
transcript folder that does not exist (the agent never ran here) counts as no
sessions, not as an error:

| Tab | Address | Transcripts |
| --- | --- | --- |
| Claude Code | `/sessions` (or `/sessions/claude`) | `~/.claude/projects/` (or `CLAUDE_CONFIG_DIR`) |
| Codex | `/sessions/codex` | `~/.codex/sessions/` (or `CODEX_HOME`), named from Codex's `session_index.jsonl` |

**More than one transcript folder.** A tool that keeps a separate Claude config
dir or Codex home per profile (T3 Code does) writes its sessions outside the
folder above. List those folders under `agentHomes` in the private
`.dodd/machine.yaml` ([project-context.md](project-context.md)):

```yaml
version: 1
agentHomes:
  claude:
    extraHomes: ['<absolute path of a Claude config dir, the one that holds projects/>']
  codex:
    extraHomes: ['<absolute path of a Codex home, the one that holds sessions/>']
```

The tabs, the search and Untracked then read every folder. A session id found
in more than one folder shows once, from the first (the default folder before
the extra ones). Rows and the detail name the folder they came from. Only
absolute folders that hold `projects/` (Claude) or `sessions/` (Codex) count, up to
10 per agent; a repeat of the default folder is skipped. With the key unset, a
workspace-scoped dashboard or an unreadable registry, nothing changes. Session logs
link by session id, so `session_log_write` marks a session from any folder as tracked.
Resume a session from an extra folder with that folder as `CLAUDE_CONFIG_DIR` (or
`CODEX_HOME`) in the shell.

With only one agent there are no tabs. Each tab has its own list, filters,
search and detail. The rest of this section is the Claude Code tab; the Codex
tab follows.

**Kinds:**
- All;
- Interactive;
- Scheduled (job runs, grouped by job, with their cost);
- Untracked: interactive sessions from the last 7 days that no task, session log
  or dismissal covers. A session log is any session folder's `summary.md`, `handoff.md` or
  `interaction-log.md` with the session's id as `session_id` or an older `claude_session`, `codex_session` or `antigravity_session` key, under a mission.

**Filtering.** Type to filter by label, project, id and model. Press Enter to
search the full text of every transcript: your messages, Claude's replies, tool
inputs and outputs. A conversation of any length is searched (a short one is not
hidden), and only the newest search's results are shown: a slower earlier answer is
dropped.

**Detail:**
- the conversation (Conversation and Tool calls are a tablist: one Tab stop, the
  arrow keys, Home and End move between them);
- tool calls, with errors and blocked calls in full;
- one compact line of stats (turns, errors, blocked, tokens with the output share,
  compactions) between the tracking panel and the tabs, and topics;
- a copy-resume button (`cd "<folder>"; claude --resume <id>`, for PowerShell or
  bash).

Tracking buttons link the session to a task, make a task from it, or dismiss it.

Secret-looking values are masked in search snippets and tool summaries. The text
of the conversation itself is shown as written.

**The Codex tab** has the same list, search and detail, with these differences:
- **Kinds:** All; Yours (started from the Codex CLI, app or IDE extension); From
  Claude Code (tasks the codex plugin handed over).
- **What a session shows:** what you typed, without the context Codex adds as
  user messages (environment, `AGENTS.md`, IDE context); Codex's replies; tool
  calls (a non-zero exit code is an error); tokens, with cached input apart.
  Codex records no cost and no refused calls, so there is no cost or "blocked".
- **Hidden:** subagent threads and sessions with nothing typed, as on the Claude
  Code tab.
- **Resume:** `cd "<folder>"; codex resume <id>`.
- **Not tracked:** Codex sessions are not linked to tasks or session logs, and
  are not in Untracked or Needs you.

### Versions and updates `/system?tab=versions`

The core and every pack in one list, with what an update needs from you above it. It has a count while a release of the core or a
pack is waiting. It replaced Dodd status (`/status`) and Packs (`/packs`); those addresses, `/packs/<pack>` and
`/library/health?tab=install` lead here with their query. Opening it only reads files of this PC.
- **A row** is the core or a pack, by the name that it gives itself (`label` in its `dodd.pack.yaml`, else its id; the address always has
  the id): the installed version, the newest release, one state, and its pages and jobs. The newest
  release is what the last release check found for that repository. It says "Not checked yet" until one has, and "Check failed" when it
  could not be reached; the installed version never stands in for it. The state is Up to date, Update ready, Update failed, Not a release,
  Changed here, Not checked yet, Check failed, Check is old, Not checked, Off, Held, Not compatible or Unavailable, and the line under the
  row says why. Up to date means: a check under about two days old, no newer release, and a checkout on its release tag without local
  changes. A development checkout of the core says only that; its branch, commits and changes are in its panel. A failed update marks the
  rows that it named, and a failed restart none. The rule for a checkout is `versionHealth` (`lib/version-tone.ts`), the row `versionRows` (`lib/version-rows.ts`). Staging is
  not held to the tag, branch or local changes.
- **An open row** (`?pack=<id>`, `core` for the core) shows today's panel beside the list. The core's has its version, release tag, branch and
  instance, and the commands of the update and the full check. In the versions layout (the core runs from a release folder,
  `versions/dodd-core@<version>`) there is no branch. A pack's has a summary (version, modules, jobs on, pages), its pages with Open
  page, its folder and release, and one block for each module: jobs, config values and the names of its secrets. Secrets are never
  checked here, since a pack's scripts load their own env files.
- **The switch** on a row turns a contract pack on or off on this machine (`packOverrides` in `.dodd/machine.yaml`). A pack that is off keeps
  its settings, caches and history, and its pages leave the menu at once. What came of the press (services restarted, missed runs
  that are not caught up, what waits for the next start) stands on the row until a newer read of the page says something else.
  "Not known" beside the switch means that the answer got lost: the page is read again, and the switch shows what it found. Which packs have a switch and what it reaches:
  [modules-and-packs.md](modules-and-packs.md), "Private override".
- **Update now** above the list is the one update of the core and every pack, so no row has a button of its own. When another window has
  started an update or a restart already, a press follows that one and starts nothing. See below. **Restart** restarts the dashboard after a question.
- **Check for releases** runs the `release-check` job through the same trigger as Run now, also while scheduled jobs are paused. A run
  started on Jobs or by the schedule shows here too, and the page is read again when it ends.
- **Above the rows:** a release that waits, an update that runs, a failed or blocked update with Retry restart and Clear message, a failed
  command-line upgrade, a check that failed, never finished or could not reach a repository, and parts of packs that are not loaded.
  When going back after a failed update did not finish, it says how to finish it (`upgrade.mjs --recover`).
- **What can't be read is named** above the rows, with Retry: the settings, a pack's folder, `.dodd/machine.yaml`, `dodd.packs.lock.json`,
  the run store, the record of the migrations, the last update, upgrade or check, a pack's `package.json` or its git. Only a file that was
  never written counts as empty; the rest of the page stays (`lib/data/version-sources.ts`).
- **Migrations waiting:** the workspace migrations not yet done, with the command for each (`migrate.mjs --json`).
- **Waiting for a release:** for the core and each pack, what its release branch (`stage`, else the remote's default branch) has that the
  newest release tag lacks, as the last `release-check` run found it. A line opens to the merged PRs, the branch tip and the compare page.
  The job fetches the branch into a private ref (`refs/dodd/release-check/<branch>`), so a release folder gains no `origin/*` branch. It is
  informational and adds nothing to the count or to Needs you.
- **Update history:** the last one-click update, the last command-line upgrade and the last release check. A line opens to every field its
  status file has. An update still at work after ten minutes reads "Did not finish". Code that installed does not prove that the dashboard
  restarted, so the two are separate. A newer independent successful command-line upgrade that matches the installed revisions makes an
  older blocked or failed update history. A nested run never hides its outer updater's restart failure, and an update at work is never
  superseded. The rule is `updateOutcome` in `ops/scripts/lib/update-receipts.mjs`, which compares the folders on their real paths.
  Readers outside the dashboard get the same answer from `node ops/scripts/update-status.mjs --ws <workspace> [--json]` (read-only;
  `--core <checkout>` checks another install's core); the health widget uses it (docs/widget.md).
- **Notes on packs:** a pack that the shared lock names and this machine does not have, a page that is off because its optional pack
  is missing, or an "off" that is still remembered for a pack that is gone. The last one is left out while the settings or a pack's
  folder can't be read, since an installed pack would look the same.
- **Keyboard:** the "Single-key shortcuts" switch turns `n`, `1`-`7`, `j`, `k`, `/` and the other single-key shortcuts off in this browser (stored
  there as `dodd.shortcuts`, not in the workspace; see "Keyboard" below).

CLI completions write `<state>/updates/cli-status.json` and an immutable dated
JSON receipt plus log under `<state>/upgrades/`, including before/after revisions,
timestamps and any parent updater attempt. In the versions layout `after` names the
release folder each moved repo's junction points to once the upgrade switched it. The updater owns
`<state>/updates/status.json` and preserves atomic transition receipts under
`<state>/updates/history/`. Its copied runner uses only Node built-ins. It waits
up to 30 seconds for the restarted dashboard to listen before reporting success;
a missing launcher, spawn error or timeout records a restart failure. CLI
migration/doctor failures produce a failed receipt and nonzero exit. Neither
command writes receipts with `--check` (release-tag fetching still occurs).

**The update history's read** (`GET /api/install/history?limit=<1-100, default 20>`; the page above doesn't use it
yet) lists past updates from those receipts, newest first, and stores nothing. It answers `{rows, total, lastCheck, unread}`:

- **A row** is one attempt with its last state: `{id, at, by, outcome, what, reason}`. `by` is `dashboard` (the one-click
  updater, also as `dodd update`) or `terminal` (`upgrade.mjs`). `outcome` is `updated`, `failed`, `rolled-back`,
  `rollback-incomplete`, `restarted`, `blocked`, `running` or `stopped`. The last two are an attempt whose last record is
  a step: `running` for 30 minutes after it, then `stopped`. A step dated more than 5 minutes ahead of the clock counts as
  `stopped` at once. A rollback in a terminal upgrade is `failed`. A run with
  nothing to install, or one you declined, is no row. A terminal run that was a step of a dashboard attempt is part of
  that row; which finished ones count is the Feed's rule. The Feed has no row for a pack whose folder has a space in its
  name, and this list has one. `id` holds the attempt's own id or time where it looks like one, else a hash.
- **`reason`** is one of a few fixed sentences, or null: the receipt's own text, with its paths and names, is never
  shown. A table in `lib/update-history.ts` picks the sentence by a part of the updater's message, the most serious
  first; what it doesn't know reads "The update failed. Its receipt has the details." (or the words for its outcome).
- **`what`** lists `{name, from, to}` for the core (`core`) and packs. A name that is not lower-case letters, digits,
  hyphens and spaces is left out, and a version that is not `x.y.z` is null.
- **`lastCheck`** is `{at, ok}` of the last release check, `ok` when every repository answered, or null before the first.
- **`unread`** names a folder, a receipt or the check's record that can't be read; the others are still listed.

**Update now** appears when a release of the core or a pack is waiting (a Needs
you row links here too). It runs the preflight first (`GET /api/install/update`).
The preview shows upgrade blockers, such as uncommitted changes in a single
checkout or a pack missing from the versions layout. It also checks for Windows
processes that hold the checkouts (for instance a `--stdio` MCP server or
the shared HTTP MCP server; sessions connected over HTTP survive restarts because
their transport is stateless, whereas stdio sessions lose the Dodd tools until
restarted; `update.mjs --stop-mcp`). After your yes
(`POST /api/install/update`), `ops/scripts/update.mjs` starts outside the
dashboard's process tree: it stops the dashboard, runs `upgrade.mjs --yes` (the
core and packs; automatic migrations only), puts the code back if an install
fails, and starts the dashboard again in its own window. The page waits and
reloads when the dashboard is back. Not offered on the staging dashboard.

With a [module launch adapter](configuration.md), the updater
uses the module to stop and start the dashboard. It waits for one module build
when an upgrade leaves a missing or stale build receipt. A failed build is
recorded as a restart failure, with its output in the update log. The 30-second
startup check begins once the build finishes.

Its count is what needs you: migrations waiting, packs that do not fit, a newer
release of the core or a pack, and a current failed or blocked update/CLI attempt.
Earlier failures remain visible as history after a qualifying successful run.
`doctor.mjs` is the full check ([maintenance.md](maintenance.md),
"Checking an install").

### Pages of a pack `/packs/<pack>/<page>`

A pack declares its pages in `contributes.pages`. Each stands in the host frame every pack
page shares: the trail to Versions and updates, the pack and its version, and About (its
record there) and its pages as one switch. Each shows the module sources it lists, drawn
as on System, or the snapshot the pack wrote. An unknown pack or page answers 404
with a page of its own that points to Versions and updates.
A source a page lists is shown only there. On a phone a pack page has a way back to
Versions and updates, and a table of records is a list of cards, as on Inbound. A snapshot
that failed, one not yet produced, and a page none of whose sources is installed
each use the state kit's error or empty block. A pack that is off or unusable
shows the same blocks instead of "not found".

On a phone, too, a pack's pages are reached from Versions and updates; More lists none.

### Activation `/review/activation`
A page of its own under Review (frames 0166, phone 0167). What Dodd delivers (workspace skills, Stop-hook
checks, project app code) waits here for your approval, and the approved revision stays in effect
meanwhile ([activation.md](activation.md)).
Register and inspector (the register + inspector v2, `components/register`): the groups that wait on the
left under a column header (group, kind, state, files, approved revision), the first one shown beside
the list on a desktop until you choose another, each with a state word and glyph
(New, Changed, Removed, Cannot be approved, Approval record damaged, Restore requested); the
selected one (`?group=<key>&state=<state>`) beside it, as a sheet below 1240px and a full page
with Back on a phone. The inspector shows **every** file: a new or removed file in full, a
changed one as a line diff, an unchanged one as a row with its hash (a check: the approved and the
current command list side by side, after a summary that leads the body: each command that changed
in place ("1 changed · <name>", old and new), was added, repeated or removed, in full, and "Order
changed" when the shared commands run in another order, with a link to the full comparison in
execution order; the lists are compared with repeats counted), both digests, the group's history and the line "Approval
applies on this machine". **Approve revision**, **Approve removal** or **Approve restore** stays
disabled, with the reason beside it, until every file is on the page and the box "I reviewed
all N files" is ticked; the click sends both digests, and a group that changed after the page
loaded answers "stale" and writes nothing. While the state is missing or damaged the page shows
**Approve current set** instead (skills as committed at `HEAD`, checks in full, app code never
part of it). Below the register: skills that are links (not delivered) and the last 20 approvals.
On a desktop the page fills the window: the register scrolls on its own and the inspector is as
tall as the space under the tabs, so its footer with the box and the approval is always in view.

### Review `/review`
Everything that waits for the owner's decision is in one list, and each item is decided in the panel beside it.
Two tabs: **Waiting**, with its count, and **History** (`?tab=history`).

**Waiting** (frame 0037, phone 0039) lists questions, lesson candidates, lesson changes, knowledge updates,
activation, ideas, Inbound requests and the feedback reports of agents, the one that waits longest on top. A row has the kind, what is asked, a line under it
(the answers of a question, or what the main choice does and to what), the risk, who asked, since when and the project. Search, **Kind** and **Project** narrow it
(`?q=`, `?kind=lesson,question`, `?project=ORBIT`, `none` for items without one). An Inbound request says where it is
("acme/orbit#17"). Under the queue stand the **Owner actions of roadmaps** (Kind: Owner action). They are counted and found like the rest, at the project
of their task or else of their roadmap, and lead there, as they are done there. Three groups are for
information and are not counted: **Can't be applied** (a knowledge update whose file has changed or gone, or that is too large or can't be read
here: it can be declined, and often sent back with a note), **Can't be decided yet** (the row says why) and **Held back** (lesson candidates over the
weekly limit), which is folded at first. A store that
can't be read is named above the list, the other kinds stay, and the count says "at least" ("9+").

**Several at once.** **Select** puts a box before each lesson candidate and idea, the only kinds that can be rejected
together. **Reject 2** takes one reason and sends it for each of them, as it was shown when it was chosen
(`apps/control-plane/lib/review-several.ts`). What didn't go through is named with its reason. What can be tried again stays chosen;
one that was changed or decided meanwhile doesn't, so it is read before it is chosen again. The reason stays until all are through,
and is kept in this browser. Under **Can't be applied**, **Decline all 3** closes the updates that the filter shows after a
question, each with its own request; one that fails is named and stays.

**Paused.** While lessons or activation have no approved set on this machine, or the record of it is damaged, an alert says so. **Look
at the set** lists what would be approved, a check with its commands in full, and only there, with the box ticked, is **Approve current
set**. It approves exactly the texts that were listed; a set that changed meanwhile is listed again and needs a new tick. Every page that
names this fault takes its words from `apps/control-plane/lib/review-paused.ts`.

**The panel** (`?item=<kind>:<id>`, frames 0037 to 0040) has two tabs. **Summary** shows the text, the fields that
change, the files, the evidence and, closed, the revision details. **Compare files** (`?pane=compare&file=2`) shows each
file before and after. The Decision bar stays at the bottom: each choice says what it does, or what it still needs. On a
phone the panel fills the screen, with Back.

**An item's own page** (`/review/<kind>/<id>`) shows and decides the same, from the same code. **Open full page** in the panel leads
there and keeps the filter and the open tab; "What waits" and the trail lead back to the queue with that filter. An id is one part of the
address, so a "/" in it is written `%2F`. After a decision nothing else opens by itself. An address of nothing that waits says that it
was decided and when, that nothing records what became of it, or, for an item that goes away while it is open, that it doesn't wait any more. A
kind that doesn't exist shows "Page not found", with HTTP 200, because the loading screen was already sent.

- The panel offers what the item's `actions` say and nothing else; it knows no kind. `apps/control-plane/lib/review-decision.ts` turns
  the actions into choices, and `scripts/review-page.selftest.ts` holds every kind to it.
- A decision goes to the item and the revision that were on the screen. If the item was changed while it was open, nothing
  is written: the new text is shown, what was typed stays, and **Review it** comes before the choices. If it was
  decided elsewhere, the panel says when, and that nothing was written again.
- An activation group is approved with the digests of the texts that were shown. A file that can't be shown (it isn't
  text, or it is too large) blocks the approval, and the panel says so.
- **Evidence** is one part for every kind: sessions, files and what an agent wrote. A path is a link where a page shows that file.
- A lesson candidate that the monthly review would word differently shows both texts. **Accept** takes the original wording, **Accept as
  suggested** the other one, and says which suggested fields can't be taken.
- **Ask for changes** sends a lesson candidate, a knowledge update or an idea back with a note. Lesson changes and activation have no such
  route: the panel says how to get them changed.
- A lesson change shows the fields that change and both versions of the file. Approval covers the fields; agents read the text
  from the file, so a change of the text alone doesn't wait in Review ([lessons.md](lessons.md), "What needs approval").
- An issue on GitHub is posted in two steps: **Open an issue** shows the exact title and text with the result of the leak
  scan, and only then asks. After a finding the button is **Post anyway**.
- A feedback report of an agent is shown whole and as it was written, never as Markdown, with its kind, page, address and
  technical details. **Keep** leaves it in the workspace and in the history; nothing is sent. **Reject** asks once more and
  deletes it for good: the Feed says when a report was rejected, and nothing anywhere says which or what it said.
- After a decision the next item of the same filter opens by itself, but not while you type elsewhere. When nothing is left,
  the panel says "Queue clear". The confirmation says what happened: when a part of it didn't come true (the memory file
  stayed as it was, the copy for agents couldn't be updated), it says so and the next item waits for **Next**.
- An item that goes away while it is open is "decided" only when it was decided on this page or a store says so after the
  item was read. The lessons store keeps nothing of an approved removal, and a rejected feedback report is deleted, so a link to one says that nothing records it.
- What was typed is kept in this browser with its item, through an error, another item, another page and a reload, until the item is decided or gone. Leaving asks nothing. When no answer comes, nothing is sent twice: **Check again** reads what
  became of it.
- Opening and reading an item writes nothing.

**History** holds the latest 20 applied, declined or unavailable updates (an unavailable one
gives the engine's reason), the owner's approvals of skills, checks and apps (receipts; the
first approval of a whole set stays on the activation page), and sets that were applied and then changed ("Changed
since applied": applying again is impossible, so there is nothing to decide). Each
row opens its receipt in the inspector (`?item=`): the outcome, where and when, and **Open the review page**; it has no
action. What could not be read is named above the list.

A decision request of Inbound is the same item as its Inbound row: its id is `inbound:<source>/<row key>`, and
archiving the row there ("Archive in Dodd") clears it from Review until the row shows new
activity. A provider's routine rows, with no `decision` marker, appear in Inbound only.
Review waits at most 8 seconds for the feed. A source that fails, or a feed that does not answer in time, is named above
the list, and the page shows the decision requests the caches already hold.

`GET /api/review/queue` gives the list of the page: questions, lesson candidates, lesson changes, knowledge updates, activation, ideas
from sessions, Inbound requests and the feedback reports of agents that wait, in one list, oldest first, an item without a date last.
Each item says what is asked, who asked, its project and what the main choice does, and
carries the calls that decide it: routes that exist, bound to the digest, revision or answer
state it shows. `count` is the items that can be
decided now and the owner's actions of roadmaps (`ownerActions`, beside the list). It leaves out an update that can't be applied
any more (`leftover`), and the menu, the tab, the project pages and `GET /api/counts` take it from the same function
(`waitingOf` in `apps/control-plane/lib/review-queue.ts`). Candidates over the weekly limit (`held`) and the paused notices are given beside
the list and never counted.
`unread` names what had to be left out, and `partial` then says that the count is "at
least": a store or an Inbound source that can't be read, a module that doesn't load as it should, a damaged question, candidate, idea, feedback report
or knowledge update, an undecided knowledge update whose project was renamed or removed, an interrupted one of several files when one of them can't be read, damaged requests for checks and restores, and knowledge updates beyond
what one read takes, and a roadmap that can't be read in full. The projects' settings (`source: "project"`) are named without `partial`: without
them items show no project, and none is missing. A skill or app folder that is a link can't be approved; it is
neither listed nor named here.

Reading the list decides nothing. The readers it shares with other pages write as they do
there: the lessons' parse cache (`.dodd/lessons/index.json`) is written again when a lesson
file changed, reading the roadmaps deletes the presence records of sessions that were last
seen more than 24 hours ago, reading the feedback reports deletes what a write that was stopped more than an
hour ago left behind, and the Inbound sources refresh their caches. For the GitHub pack
that is a `gh` search, at most one a minute, whose result goes into
`.dodd/cache/github-inbound.json`.

**A decision in Review applies to the item as it was shown.** Every call that depends on the
item's state carries the digests it was shown with. When the stored item is another one, the
route writes nothing and answers 409 with a sentence in `error` and a `reason`:

- `{ error, reason: "changed" }`: the item, or what it would be merged into, isn't what was shown;
- `{ error, reason: "decided", at }`: it was decided meanwhile; `at` is the time, or null when
  the store keeps none. This one wins when it changed too.

A question that was removed (404) and a candidate whose own lesson id was taken since (400) carry
`reason: "changed"` too; an id that the owner's edit of the draft leads to doesn't. A refusal without `reason` is another one, for example the leak scan's, a
busy store, or an update of several files that was interrupted: its `error` says what to do.

These calls sent twice are answered as done the second time: approving a lesson, a skill, a check
or an app, applying or declining a knowledge update, admitting or rejecting a lesson candidate, and the same
answer or dismissal of a question with the same `request_id`. Accepting a candidate, a merge, a
restore and a decision on an idea from a session get `decided` the second time.

**Decline** closes a knowledge update for good without applying it
([project-context.md](project-context.md)). It is offered for an open one, and it is the only
choice when a file changed since it was proposed, when a change is longer than Review shows, or
when a file isn't available any more, is larger than 1 MiB now or can't be changed here. An
interrupted update is finished first. Only an interrupted update of one file that Apply can't
finish any more, because the file holds neither the old nor the new text or is out of reach, is
offered Decline too, and its `effect` says that part of it may be written.

**Reject several** (the page: "Several at once", above) is `POST /api/review/reject-several` with `{ items: [{ id, expected }], reason }`:
1 to 50 lesson candidates and ideas (`rejectTogether` on the item), each with the `expected` of its
own Reject. It is as many single decisions as items. The answer names the ones that are `done` and
the `refused` ones, each with `reason` (`changed`, `decided` or `error`) and a sentence in
`message`; those stay as they are, and none undoes another. `done` means that the item is stored
with this reason and as the owner's decision: one that was rejected before in another way is
`decided`, and the very same request sent again is `done` again. `outcomeFailed` names the ones of
`done` whose tracked outcome couldn't be written; the same request writes it later. When a list
stays locked, the rest isn't tried: each is `refused` with `error` and "Try again".

**Ask for changes** (`ask-changes`, with `needs: ["note"]`) is `POST /api/review/ask-for-changes`
with `{ id: "<kind>:<id>", expected, note }` and answers `{ id, changesAsked: { note, at } }`. It
decides nothing: the item waits, counts and keeps its `expected` as before, and shows the note in
`changesAsked`. A second note replaces the first; the store keeps both. Once the item is a new
version `changesAsked` is null again. It is offered only where an agent reads the note:

- a lesson candidate, a held back one too, and an idea: `lessons.mjs queue` and `proposals.mjs list` /
  `show` print it, and `dodd:improve` and `dodd:maintain` act on it, once;
- a knowledge update that isn't interrupted and whose files are there: `knowledge_update_get` and
  `knowledge_update_list` give it, and the agent answers with a new proposal;
- not a question (**Another answer** reaches the asker), a lesson change, activation, an Inbound
  request or a feedback report: no agent reads those again before the decision.

The reason of a Reject or a Decline and a note are kept with the item, at most 800 characters; a
longer one is refused, never cut. `decidedBy: "me"` is stored only for a click on the dashboard's
own page. **Decline**, **Reject several** and **Ask for changes** take nothing else: an agent, curl,
another origin and an address the dashboard doesn't trust get 403 `browser-only`, and no MCP tool
does any of them.

What an action (`actions[]`) needs before its `call` is sent; `reviewRequest`
(`lib/review-queue.ts`) builds the body and stops while something is missing:

- `needs`: what the owner gives first (`reviewed`, `confirm`, `reason`, `note`, `text`,
  `target`). A merge takes the target's id and digest; `target` holds the suggested one, which
  is still the owner's to choose.
- `optional`: what the owner may give as well, such as the reason of **Decline** or **Reject**.
- `first`: a call that runs before it without another click, such as admitting a held candidate.
- `preview`: a call whose answer the owner reads before a second click. For an issue it gives the
  exact text and `expectedText`, and only that text is posted.
- `onlyWith: "findings"`: offered only when the preview found something, as **Post anyway** is.

`risk`, on an action and for the main choice on the item, says that it posts publicly (`public`) or
writes outside the workspace (`outside`). `suggested` is the advice of the monthly review for a
candidate or an idea, when the item offers that action: `action` is the action's id, `target` what
to merge into while that one exists, and `note` the reason. `edits` names the fields of a
candidate's draft that the advice changes, with a label and the advised value, or is null. Accept
as it stands writes the original wording, and its `effect` says so. The list cuts the values; the
item in full has them whole, each with `send`: what the page puts into `edits` of Accept's body
when the owner takes that change, or null when the route can't take it (folders, or a guard to
remove), and then the page doesn't offer it. `reach` and `needs` there are those of the lesson with
the edits sent: whoever sends any of them needs both these and Accept's own `needs`.

`reach` says when a lesson candidate goes to every session (`always`), asks before or refuses
matching tool calls (`guard`), or has a prompt trigger that fits nearly every message (`prompts`
names the words, such as "the"); its Accept then needs `reviewed`. Text that agents wrote is quoted
and cleaned of invisible characters, and an option that reads like one of Dodd's own buttons is
shown as `Option 1: "…"`. "Asked by" never shows a path, and names a job only when there is one of
that name now; when not every job definition can be read, the effect of an answer says so.

`GET /api/review/item?id=<kind>:<id>` (`loadReviewItem`) gives one of these items in full, and
reads only the store of its kind. It also only reads. `status` says what became of it:

- `waiting`: the `item` as in the list, with
  - `summary`: the whole text as Markdown, never cut. A character that can't be seen is written
    out, for example `[U+202E]`, except a joiner inside a word that needs it or inside an emoji.
    For a lesson candidate it is the lesson that Accept writes. It is null for activation and
    Inbound, whose own pages show the content, and for a feedback report, whose words are in `texts`;
  - `facts`: what its source says in a word or an address, each with a `label`, a `value` and, for a page of this
    dashboard, an `href`; `texts`: texts to show as they are and not as Markdown, `code` for technical ones. Only a
    feedback report has them;
  - `changes`: for a lesson change, the fields that differ from the approved lesson, with `before` and `after`; `remark` says what approval covers;
  - `files`: each file that approving writes or delivers. Of a knowledge update: `path`, and from `line` on the text it
    was proposed on (`before`) and the `proposed` one. Of a lesson, skill, check or app: the approved text and the one that waits, `null` where there is no such file, and
    `fault` when a text can't be shown. `holds` says which of them the file has now,
    `other`, or `unknown` when a file of the update isn't available any more; `cut` that the change is longer than Review shows; `note` what changes when the
    two texts can't show it, such as blank lines. When the update isn't the one
    in the list any more, the answer is `unread`;
  - `evidence`: `references` (paths, as text; nothing opens them) and `sessions` (with a link
    when the session's log names it);
  - `revision`: label and value pairs, such as the triggers of a lesson, the files of an update
    and the digest it was shown as; for a lesson change also what was approved before;
  - `mergeTargets`: what Merge can go into now, each with the `expected` that the merge sends as
    `expectedInto`;
- `decided`, with `decidedAt`, null when the store keeps no time;
- `unknown` (404): nothing of that id waits, and nothing says it was decided;
- `unread` (503): its store can't be read or is paused, and `reason` says which. A lesson, a skill,
  check or app, and an Inbound request can wait again after a decision, so they are `unread`, not
  `decided`, while the store that would say so can't be read.

`GET /api/review/history?kind=&project=&q=&before=&limit=` gives what was decided, of every
kind, in one list, newest first (no page uses it yet): answered and withdrawn questions,
decided lesson candidates and ideas, the approvals of lessons and of skills, checks and apps,
applied and declined knowledge updates, archived Inbound requests and the feedback reports of agents
that were kept. A row has the id its
item had while it waited. One item can be decided more than once, so a page needs `id` and `decidedAt`
together as a row's key. The first approval of a whole set on a computer is one row.
`kind` and `project` take comma lists (`project=none`: no project), `q` looks in title,
detail, project and target, `limit` is 1 to 100 (50), and `next` goes into `before` for the
page after. `total` is what the filters match, `all` what there is.

The list says only what the stores keep:

- `decidedBy` is `me` for lesson and activation approvals, for a candidate whose lesson was
  approved with the same click, for a question decided with the state its page showed, and for
  a rejected candidate or idea and a declined update whose store says that the owner's click
  decided it, and for a kept feedback report. Otherwise it is `null`: applied updates, merged candidates and archived requests
  don't record who.
- A declined update and a rejected candidate or idea have their reason as `detail`, if one was given.
- A lesson's approval state keeps the latest approval of each lesson only, and an approved
  removal leaves no record.
- An archived Inbound request is listed from the source's row while the source sends it, and
  from what the archive recorded after that. A row archived as routine stays routine, also if
  its source marks it later. A request archived before the archive recorded it is listed only
  while its source sends the row; a row that couldn't be read when it was archived is counted
  in `unread` once its source no longer sends it. The archive drops entries after 120 days.
- Skills, checks and apps keep a limited number of earlier revisions.
- Where a private record is gone, its shared outcome under `content/outcomes/` stands in,
  with less in it.
- A rejected feedback report is deleted, so it has no row.

`loadReviewHistoryItem(id, decidedAt?)` reads one decided item by its address, however far
back: the row, the summary and, for an applied update or an approval of a skill, check or
app, the files before and after. Where those aren't kept any more, `filesGone` says so.
Without `decidedAt` it is the latest decision with that id.

A store that can't be read is named in `unread` and `partial` is true. The stores are read
again only after one of their files changed, the applied updates apart from the rest: saying
which can be restored takes the most time, so a changed task or question doesn't pay it.
Reading decides and writes nothing.

**Ties.** `GET /api/ties` says what waits for you and which agents work, per project, mission
and roadmap step, for the pages that show it in their rows (Missions). `?project=<key>`,
`?mission=<slug>` or `?roadmap=<slug>` gives that part of the full answer:
`{ projects, missions, steps, partial, unread }`, each of the first three a map of
`{ waiting, working }`; steps are keyed `<roadmap>/<stream id>:<step id>` (a step's id is its
own within its stream only), and a key without anything is left out, as is a step without an id.

- `waiting` holds what the list above counts, oldest first and then the owner's actions of roadmaps (`kind: "owner"`,
  at the places of their task, or at their roadmap's project), so a project's number is the list filtered by that project. Each has `since` and `askedBy`
  (`label`, and `task` when a task asked and gets the answer).
- An item is at its own project; at the missions and steps of the task that asked, or, for one
  found in a session's log, of the tasks that name that session (`sessions`,
  `worker.session`; none when those are of different missions); and at the mission in whose
  folder it was found (for a session's question, each mission that holds a log of it).
- A task is at the missions it names (`[[<slug>]]`, or `project: <slug>`), or, when it names none,
  at the one its task project's `link` is about; and at the steps that use it.
- `working` holds the sessions working now (the last 10 minutes), each with `startedAt`. One that names a task
  (`presence_set` `task`, its id or key) is at that task, open or closed, and at no place when
  the name leads to none. Otherwise its worker session or its worktree says the task. Either way it
  takes that task's project, missions and steps. A session without a task is at the projects
  whose `project.yaml` (an older Worktrees profile too) lists the repository of its checkout,
  else nowhere. An older profile may write a remote as `owner/name` or as a GitHub address; a
  newer file takes `owner/name` only. A child session (`presence_set` `parent`) is left out
  while its parent works on the same task. `startedAt` is when the session's
  record was first written, in UTC, also when it paused since; `null` when the record doesn't say.

The read never waits for Inbound, whose requests are at none of these places; a tab that isn't
loaded is named in `unread`, and `partial` is then true. So is any other source that can't be
read: damaged, or not allowed. Only a path that isn't there counts as empty. A damaged approval
record is named too, and so is a project file with a value of the wrong kind.

The waiting items come from the read the shared counter keeps (`GET /api/counts`): read again
when a file it came from changes, at most 30 seconds old, and never kept when a store failed.
A new session log is no such change, so it can take 30 seconds to put a question at its
mission. A roadmap's steps are kept until a file of it or a task file changes, and not at all
while it can't be read whole. Which sessions work is read on every request, from the records
written in the last 10 minutes and their parents.

The count beside Review in the rail is read from the proposals through a cache with
no timer, because reading them takes about 2 s on a real workspace and blocks the
dashboard while it runs. It is kept until something it depends on changes: the
proposals folder, the source files the proposals concern, the registry
(`project-context.yaml`), the registered projects (`content/tasks/settings.yaml`),
the lesson approval file or a lesson file (a few stat calls per request). A result
that read nothing completely is never kept, and one built from files that changed
within two seconds of the read starting is read again on the next request. When a
read failed the menu shows "–" (the phone tab no number); when the lists are incomplete it shows "N+" and
a screen reader hears "at least N". The page itself is always read fresh. The count
adds the Inbound decision requests found in what providers have already cached; it
asks no provider to fetch, so it can be low until the Inbound or Review page has loaded the
feed once. No MCP
tool, API or file format is involved.

### System `/system`

System > Jobs lists every scheduled job on the page kit (frames `0047`, `0048`; `components/jobs/JobsList.tsx`): is it
healthy, and when does it run next. One row per job with its name, what runs it, what it does, its state, its schedule, the
next run and its last ten runs.

- **Groups.** By where a job comes from (Core first, then each pack by name) and, inside that, by its purpose
  (`display.category`, [jobs.md](jobs.md); "Other" without one). Inside a purpose the order is by name, so a refresh moves
  nothing. Groups fold, and the browser remembers which.
- **State** is one rule (`lib/job-health.ts`), the same for the row, for `status=` and for a count of failing jobs:
  Can't be read, State unknown, Runs elsewhere, Running, Off, Failed, Not scheduled, Late, Check result, On, the first that
  holds. *Check result* is a run that ended well, but a tool was refused to its agent, or the agent's report could not be read
  (`degraded` in the run history). *Failing* is a job that this scheduler runs, that is on and whose latest run failed. No job is Late while the
  scheduler is off or the jobs are paused, since nothing was due to start it.
- **What runs it.** "Agent · claude" spends tokens and says so; "Script · node" does not.
- **Schedule** in words, at the time it is in the zone of the workspace (this computer): a job kept as 08:05 UTC reads "Daily at 12:05"
  in Yerevan. Where that can't be said in the same words, it is the job's own time with its zone. A job that is off reads
  "Would run daily at 07:00" and has no next run.
- **Address:** `q` (every word, in the name, id, what it does, purpose, group, source or your note), `status` (failing, on,
  off), `source`, `runner` (agent, script) and `job`, the open one. Older addresses lead to the new ones: `/pulse`,
  `?tab=jobs`, `?jq=`, `?jstate=` and `?jrunner=`; `?jcat=` and `?jgroup=` have no successor and are dropped.
  `?tab=activity` is Activity > Feed.
- **Read again** every minute while the page is visible; "Updated 1 min ago" beside the title says how old it is. What is
  open, typed or focused stays. The page first asks `GET /api/health?scope=web`: without an answer, or with one from another
  build, nothing is loaded and the line grows old. The next click loads the new build.
- **Pause all jobs** asks first; **Resume all jobs** does not. What falls due while paused is skipped, and the answer names
  the jobs with a missed run that will not be made up, also one missed before the pause. Run now still works, and a job that
  runs elsewhere goes on.
- **Alerts** say what is wrong and what it does to the jobs: `dodd.config.yaml` can't be used, the scheduler is off (with
  the number of jobs that will not start and the reason; the scheduler's own words are under Details), all jobs are paused,
  or a job that is on has a schedule that can't be used, such as an unknown time zone. A dashboard on standby says that
  another Dodd process starts the jobs.
- **What can't be read** is named above the rows with the reason, and the rest stays: one definition, the packs, or the
  history of runs (then states and runs are "unknown" and "unavailable", never 0; the groups and what a job does stay, from
  its definition). If the jobs can't be read at all, the
  page says so and **Retry** reads them again.
- **The open job** (`?job=<name>`; beside the rows above 1240px, a sheet below that, a full page with Back on a phone; a name
  with no job shows "Job not found"):
  - the run that a link names (`?job=<name>&run=<id>`, as in Activity > Feed), however old: when, outcome, error and the
    end of its log. It goes from the address when another job is opened or the job is closed;
  - what the job does: one sentence, and the full `description` in a fold;
  - the note ("Why it is off" for a switched-off job): saved to `jobs.<name>.note`
    when you leave the field. The page keeps what you type here and in Change schedule for each job until it is saved or
    cancelled: when the list is read again, filtered or shown at another width, while another job is open, and when the
    job's state can't be read or the job itself goes away. What could not be saved is said, with the name of the job;
  - "Needs attention" for a late, failed or degraded switched-on job: the failure
    streak, the error and the blocked tools;
  - facts as label and value rows: schedule, next run, source, runner, last success,
    30 days (completed, failed and interrupted runs add up to the number of runs; refused, missed
    and skipped ones are named apart as not started; [jobs.md](jobs.md), "Run outcomes");
  - the last run, and the **run history**: the last 20 runs, newest first (when,
    trigger, outcome, duration, cost for Claude), each with its own log on demand
    (`GET /api/jobs/<name>?tail=200&run=<id>`, which reads only a log path run-state
    recorded for a run of this job, of any age);
  - a footer with the switch "Runs by itself" (writes `jobs.<name>.enabled`;
    switching on records the fire that just passed as skipped, so the job first runs at
    its next fire), Change schedule (writes `jobs.<name>.cron` and `timezone`; hourly, daily,
    weekdays, weekly or a cron expression, with the time picker) and **Run now**, which
    asks first, in the footer, for a Claude job. A job another scheduler runs has none
    of these.
- Module sources with `page: pulse` render below the list. (`pulse` is the config value;
  it means System > Jobs.)

**Providers** (`/system?tab=providers`): which agent tools Dodd reads, and from which homes. A home is the folder
where a tool keeps its data. The page only reads, and opening it writes nothing.

- **One group for each tool** (Claude Code, Codex, Antigravity) with its number of homes. The default home comes first, then
  the further ones in the order of `extraHomes` in `.dodd/machine.yaml` (above, "Sessions").
- **Each row**: the name ("Default", or the last two parts of the folder, more where two would be the same), the folder, how many
  sessions were found, the last change of one, and the state. "Folder missing": it does not exist. "Not a session folder": it
  exists without the tool's session folder. "Can't be read": it is there and can't be listed, or it did not answer within 5 seconds,
  as a network folder that is gone. "Not used here": a default home that does not exist, which is no fault; one that a variable such
  as `CLAUDE_CONFIG_DIR` puts at another place is "Folder missing". A count that is not known is "–", never 0.
- **Each home is read by a process of its own** (`scripts/read-home.cjs`), so one that hangs holds up neither the other rows nor the
  dashboard. Four are read at a time. A row says "Checking" until its home has answered, or has had its 5 seconds.
- **Counts** are session files, as the tabs of Sessions count them: folders are listed and no transcript is opened.
- **Alerts** above the list: `.dodd/machine.yaml` can't be read (the default homes still show), entries of the lists that were
  skipped (not an absolute path, a repeat, more than 10) and homes of which a part can't be read.
- **Folders are shown short**: `~/…` inside your home folder, from the workspace when it reads only homes of its own, else the last
  three parts. Full paths never reach the browser.

**Feedback reports** (`/api/feedback`; the dialog is below, the list comes with the redesign): what the
user or an agent writes down as wrong or missing in Dodd. Each report is one folder,
`.dodd/feedback/<id>/`, with `report.json` and, if the user added one, the picture. **Nothing is
sent anywhere.** A backup that includes `.dodd` includes them; an older Dodd ignores the folder.
- A report has a kind (`looks-wrong`, `doesnt-work`, `confusing`, `missing`, `idea`), what happened and
  what was expected (5000 characters each), the page's name, a dashboard address of the record, and the
  technical details, kept character for character in that one file and in no log. The title is the first
  line with something to see; it and the page's name carry no hidden characters. The address is kept as a
  browser resolves it and never leads to another site or to `/api`.
- A picture is PNG, JPEG or WebP by its first bytes and at most 5 MB, else nothing is stored.
  `GET /api/feedback/<id>/image` serves it with the response rules of a project's logo.
- `GET /api/feedback?kind=&who=me|agent&status=waiting|kept&q=` gives `{ reports, total, all, unread }`,
  newest first; `GET /api/feedback/<id>` one report. Each has a `title` and a `digest`. A report that is
  damaged or made by a newer Dodd is in `unread` with its `id` and a `digest`, and can only be rejected.
- Writing is accepted from the dashboard's own page only. The user's report is kept at once. An agent's
  (the MCP tool `feedback_report`) waits until `POST /api/feedback/<id> { action: "keep" | "reject",
  expected: <digest> }`; reject deletes it for good. At most 20 wait at a time. The one that waits is an item of
  [Review](#review-review), where it is read and kept or rejected.

**The Feedback dialog** opens from the menu's footer, from More on a phone and from the palette.
It asks for the kind, what happened and what was expected, shows the page and record it was opened from
as a row that can be taken off, takes one picture that the user chooses or pastes (Dodd never takes one) and shows
the technical details as text that can be changed or emptied. "Keep in workspace" (or Ctrl+Enter) saves
the report; nothing is sent.
- What was typed stays when the dialog is closed (Escape, Back, the cross, a press beside it) and the
  texts also survive a reload and are the same in another tab (the browser's `localStorage`), until the
  report is kept or "Cancel" gives them up; "Cancel" asks first. The picture stays until the page is
  reloaded. A save that fails says why and keeps everything.
- The technical details start as Dodd's version, the system (`Windows 11, Node 26`), the page's name,
  the packs and the page's last errors. They never hold a token, a folder, a person's name or the name of
  a task or project: `GET /api/feedback/context` names a pack only when it is in the public catalog and
  counts the others, and an error is one line made of known words: the time, then either a method, the
  route of the API with `:id` for every part a caller names, and the status (500 and more, or "no
  answer"), or the kind of an error. No message and no query. The last 10 are held in memory until a reload.
- The record is the address without a typed search (`?q=`). It is a field of its own, not a part of the
  technical details.

**Feed** (`/activity`, Activity's second tab, on the page kit): what changed, newest first, and who did it. It only reads.
The rows stand under their day (Today, Yesterday, "19 Dec", in the workspace's time zone). A row is the clock time, the
type, one sentence and who (Me, Agent, Job, or the name the record has); all of it is one link to the record. A failed job
run has a red cross and the word "failed". The mouse on the time, or the keyboard on the row, shows the exact time, which
is also the description of the row's link.
- What comes again and again is one row for each six hours of the clock (the rules are under "Rows" below):
  "sync failed 41 times since 10:00: exit 1", "sync ran 284 times since 10:00", "12 sessions started in owner/repo since 10:00".
  Several failures lead to the job, one alone to its run. Sessions without a title have no page to lead to.
  A search, or "Type: Session", shows each session.
- The sentence follows the row's `event`, so it doesn't change with what became of the record later. An event this version
  doesn't know shows the entry's title.
- A task has its project key and a mission, a task and a note the title that their own pages show now; one that is gone keeps the
  name its line has. A state is the word of the settings or, for a mission, its id as words ("moved to On hold").
- A record that is gone has no link, nor has a row whose note's file name belongs to a newer note. A note that left the
  Inbox leads to its place there (`/inbox?status=processed|archived&note=`). Every link stays on this dashboard.
- `?q=` (the search), `?type=` (task, mission, roadmap, review, inbox, session, job, release; several with commas),
  `?project=` (keys; `none` is "No project") and `?who=me|agent|job` are the toolbar. Clear takes them away.
- `?limit=` is what **Show more** raises, by 50 up to 500. After that the page says to search or filter for older events.
- `?since=24h|7d|30d|90d` has no control. The page says the range ("The last 7 days"), with a Clear of its own.
- `?days=` and `?area=`, the names of v0.50 to v0.60, move to `?since=` and `?type=` (`decision` is `review` now).
- The server filters, so a new choice is read again. The rows from before stay until then, and "Searching…" stands beside the
  first day; without an answer they stay, with Retry. "N of M" stands
  in the toolbar only when all events are on the page. A source that can't be read (damaged, or not allowed) is
  named above the rows, and the others stay; a missing one is empty.
- New lines of the activity log and installed updates appear by themselves (`GET /api/feed/events`), job runs and sessions with the next
  read. They don't move the row under the pointer or with the focus, or what is being read further down.
- An empty "Who: Me" says since when Dodd records who did something.

**The feed's read** (`GET /api/feed`, for the Overview and a project's page; Feed calls
its loader): `?type=` (task, mission, roadmap, review, inbox, session, job, release), `?project=` (keys; `none` is a row
without one), `?who=me|agent|job`, `?since=24h|7d|30d|90d`, `?q=`, `?before=` (the `next` of the page before) and
`?limit=` (50, at most 100; the page's own loader takes 500). It answers `{rows, next, partial, unread}`; a row is
`{id, at, type, title, detail, who, whoLabel, project, href, event, ref, change}`, and its `id` is the same at the next
load. A store that can't be read is named in `unread`.

- **What happened.** `event` is the log line's kind (`task.created`, `decision.withdrawn`), and for what is read from
  other stores `job.ran`, `job.degraded`, `job.skipped`, `job.failed`, `session.started` or `release.installed`. A
  change of a task's status into a closed one is `task.closed`, out of one `task.reopened`. `ref` is the record, as its
  store names it, or `null` (also for several sessions). `change` is `{from, to}` for a status (its ids; `detail` has the words: "Doing -> On hold"), `{fields}` for an edit (a note's: `name`, `title`,
  `text`, `property:<name>`), else `null`. A job's error keeps only the last name of each path.
- **Only what is known.** A row says less rather than guess. The log's lines store what tells: the categories of a
  task's two statuses, and the note's `captured` time. A note's row has a `ref` only while the note of that name has
  that time, and an `href` only while that note is still in the inbox. For lines of 0.65.0 and older:
  - `decision.answered` was also written for a withdrawal. The stored question tells which; a question that is gone or
    now says something else gives `decision.closed`, which claims neither.
  - `job.enabled` was also written for switching off. A title ending in "switched off" is `job.disabled`.
  - `task.status` is `task.closed` or `task.reopened` only when both statuses are still in the settings.
  - Of a note's lines only `inbox.captured` can be matched, by its own time (same second). The others have no `ref`
    and no `href`, and a rename leaves `change` `null`.
- **Who.** `me` is only what the dashboard's own page sent: such a line carries `via: "page"`. An MCP tool call is
  `agent`, a job's run or script is `job`. A script, the command line, a call of the API without the page, an
  installed update and every line written before this can't show it are `null`. That goes for older answers, too: their
  line says "dashboard" for the page and for a script that called the same address, and the question doesn't say who.
- **What is recorded** in `.dodd/activity/`, beside what was there: a decision made on a Review page (`review.*`), a
  feedback report that was kept or rejected (`feedback.*`, without a word of it, and of a rejected one without its id), a
  question that was withdrawn (`decision.withdrawn`), a job switched off (`job.disabled`; an older Dodd shows both
  as plain lines) and a roadmap step that changed its status (`roadmap.step`). Job runs,
  agents' sessions and installed releases are read from the stores that keep them.
- **Names.** `title` is what the record is called now: "ATLAS-7 Its title" for a task, the title of a mission or a note.
  A record that is gone keeps the log's. A comment is plain words without markdown's marks, cut at a word with "…" (a long
  address inside it); one that an older version cut at 140 characters gets the sign, too. One that is only a picture says its
  description, or "a picture". `?q=` finds a task, a mission and a session also by their id ("T-0001").
- **Titles of sessions.** From the agents' own files (as in Sessions, and also for the short ones that its list leaves out),
  else from the session's own log. `href` is the session's page, without a transcript the page of its log in the Library,
  and `null` without both.
- **Rows.** A burst of edits to one task is one row (15 minutes from the first). Three things fold by six hours of the
  clock (UTC). Such a row stands at the time of its last event, its `detail` begins with "since 10:00", and its `id` stays
  while it grows (of sessions from the second on: one alone is its own row). It counts its whole span, also what lies before the range that was asked for.
  - Clean scheduled runs of a job: `ran 284 times`.
  - Runs of a job that failed, were skipped or ran degraded, each with the same first line of the error as it is
    stored, word for word: `failed 41 times`, `since 10:00: exit 1`. Where that line is empty or ends with ":", the next one
    that says something belongs to it ("Command failed: disk full"). Another error is a row of its own, also when only the
    folder of a path is another, which the row doesn't show. Runs that ended another way between the
    first and the last of them keep their own row, and are counted here: `failed 41 of 120 times`. Without "of" nothing else
    happened to the job in that time. `href` is the job; one run alone keeps its own.
  - Starts of sessions without a title: `12 sessions started in owner/repo`, with the repository, `whoLabel` and `project`
    only where all have the same. `ref` and `href` are `null`. Not with `?q=` or `?type=session`.

  The log is read a month at a time, and a month again only after its file changed.


## Capture

| Action | Where | Writes |
| --- | --- | --- |
| Brain dump | Capture in the top bar, key `n`, the palette, the phone's Capture tab: the capture dialog. | It opens as the brain dump: one box (`POST /api/inbox`). Enter or Save saves; Shift Enter adds a line. It writes `content/inbox/<date>-<slug>.md`; text up to the first `:` becomes the name, else the first words. **More options** shows **Capture new item**: a new typed item (mission, roadmap, decision, learning, lesson) from the `content.yaml` capture spec; an inbox note from there is written by the brain-dump path too. A broken Library link opens the full form with its slug. |

Capture opens on Inbox when that kind is available. The slug is derived from the
title unless you enter a slug. In the Inbox, Process asks what to make
of the note: a task (the default; its title starts as the note's own and nothing is
written until Create) or a content item. The panel then says what was made, with a link to
it. Processing the same note again, from a stale list or a second tab, creates nothing: the
task it already became is shown.

## Every state of a page

`node apps/control-plane/e2e/lab.mjs` opens a page of the dashboard in one of its states (loading, empty, a source that can't
be read, a very long title) with made-up data, and takes its picture or its texts. A state has a name and a row of the
redesign's acceptance list: `P16 source-unreadable` is the Projects list whose decisions can't be read.

```bash
node apps/control-plane/e2e/lab.mjs list                                   # every row: which states are ready, what the others wait for
node apps/control-plane/e2e/lab.mjs check P16                              # is every state reached?
node apps/control-plane/e2e/lab.mjs pictures P16 loading empty --widths 1920,390
node apps/control-plane/e2e/lab.mjs texts P05,P16                          # every text, tooltip and name for screen readers, in texts.md
node apps/control-plane/e2e/lab.mjs open P16 empty                         # serve it, print the address
```

Files go to `apps/control-plane/screenshots/lab/<row>/` (`--out` for another folder; git ignores this one). The other options
are at the top of the file.

- **Each state has a workspace and a dashboard of its own,** on the build `.next-e2e`, whose clock and the browser's stand at
  one moment. So the same state is the same picture, byte for byte, on one computer with one browser.
- **No picture of a wrong state.** A state says which words the page has to show. If they are missing, before or after the
  picture, there is no file, the command names what the page says instead, and its exit code is 1.
- **Add a state** in `e2e/lab/states/<page>.mjs`: `url`, `change` (what to change in the files), `act` (what to do on the
  page), `expect` and `never` (what it has to show, and what not). A state that can't be shown yet is a text that says what it
  waits for. `hold: "<words>"` keeps the page loading from there on, `cut` ends the answer there.
  An `act` that changes a file while the page is open waits for `listening()` first, and says `once: true`.
  A fixture that is a program of its own is started with `run("<file>", ...)`: it gets the same clock, and counted ids.
- **It stays in its workspace.** The dashboard of a state refuses to run a job, to update and to restart, also with `open`.
- **Add a page:** copy `states/projects.mjs`, name its export like its row, and say something about every state of the row. The file is found by itself; `states/` holds nothing but such files.
- **In CI** only `e2e/fixtures/lab.selftest.mjs` (the list is whole, the files are the same on every run) and
  `e2e/specs/40-lab.spec.mjs` run: each page's usual state, that no other state's words are on it, and one state twice.
- **Every state of every page** takes minutes, so it runs only by name, in three parts side by side: `gh workflow run
  browser-specs.yml --ref <branch> -f specs=lab-all-1`, and the same with `lab-all-2` and `lab-all-3`. A state that isn't
  reached, or that has an error in the browser, is a failed test with its name.

## Acceptance runner

`pnpm --filter @dodd/control-plane acceptance` (or `node ops/scripts/acceptance-runner.mjs`)
is an opt-in browser check for dashboard page changes; it is not a CI job (the flows are the
[end-to-end suite](#end-to-end-suite)). It builds
the control plane into its own dist folder, serves it over a small synthetic workspace
on a free loopback port (never 38472-38475, scheduler and MCP off, `DODD_NO_BROWSER=1`),
and drives a headless Chrome or Edge in the dark theme, then removes the build and the
workspace. For each route, at 390x844, 1024x768 and 1440x900, it:
- runs axe-core and fails on serious or critical findings;
- fails when `scrollWidth` is wider than the viewport;
- saves a full-page screenshot to a temp folder, for PR evidence.

On the `--dialog-routes` (default `/missions`) it also opens the palette from the top
bar's search button and checks that focus moves inside, that Tab keeps to the dialog in DOM
order, that Escape closes it and that focus returns to the button.

| Flag | Meaning |
| --- | --- |
| `--routes /a,/b` or `--routes-file f.json` | Routes to visit (a JSON array of paths). Default: every static page route except the legacy redirect `/pulse`. In Git Bash set `MSYS_NO_PATHCONV=1` so `/` is not rewritten to a Windows path. |
| `--dialog-routes /x` | Routes that get the dialog check. The route needs the top bar's `.tb-search` (desktop widths). |
| `--out <dir>` | Where screenshots, `report.json` and `summary.md` go (default: a new temp folder). |
| `--browser <exe>` | Chrome or Edge to use. Without it the runner tries Chrome, then Edge, then Playwright's own Chromium; no browser is downloaded. |
| `--skip-build`, `--keep`, `--no-fail` | Reuse the previous build (it needs an earlier run with `--keep`, which leaves the build in place); keep the build and workspace; exit 0 with findings. |
| `--selftest-browser` | Run the checks against fixture pages (overflow, unnamed button, image without alt, no focus trap, no focus restore, Escape not closing, a clean page, a dialog that focuses its container) and exit; needs a browser, no server. |

Limits: overflow is the page's `scrollWidth` only, so a clipped or inner-scrolling region is not seen, and only the palette's Tab order is checked, not each page's. Ctrl-C stops the server and removes the build and workspace.

A page PR (package J) runs it over the routes it touches, pastes `summary.md` and the
screenshots into the PR, and fixes what it reports. Playwright and axe-core are dev
dependencies of `apps/control-plane` only.

## End-to-end suite

`pnpm --filter @dodd/control-plane e2e` (or `node apps/control-plane/e2e/run.mjs`) drives the
dashboard like a person, in a headless Chrome or Edge, and fails when a flow breaks or a page
breaks a layout rule. Every UI change runs it; CI runs it as the
`dashboard-e2e-1` to `-4` jobs side by side (GitHub-hosted `ubuntu-latest`; about 4 minutes a part with
the install and the build; they run when the `dashboard` group is selected), and `dashboard-e2e` is green when all four are. It is built on `playwright-core` and Node's test runner, both already in the repo.

It builds the control plane into `apps/control-plane/.next-e2e` (kept for `--skip-build`),
generates three disposable workspaces with `e2e/fixtures/e2e-workspace.ts`, serves each on a free
loopback port (never 38472-38475; scheduler, MCP and widget off; `DODD_NO_BROWSER=1`; the
sessions homes point at fixture folders), runs the files in `e2e/specs/` with `node --test`, and
removes the workspaces. The build and serve harness is `ops/scripts/lib/dashboard-harness.mjs`,
shared with the acceptance runner.

| Flag | Meaning |
| --- | --- |
| `--skip-build` | Reuse `.next-e2e` from an earlier run. |
| `--only <s>` | Only the spec files whose name contains `<s>`, or one of several with commas between them (`--only system,ui-rows`). A name that matches no file stops the run. |
| `--shard <part>/<parts>` | One of several parts of the spec files (of those `--only` leaves), for example `--shard 2/4`. Each file is in exactly one part; the parts are filled by the seconds each file took (`e2e/lib/shard.mjs`, the run prints them), so they take about as long as each other, and a new file needs no entry. A wrong text, or a part with no file, stops the run. |
| `--list` | Print the spec files this call would run, and stop. |
| `--serve-only` | Build, generate and serve, print the three addresses and wait for Ctrl-C: for exploring a page the way a spec sees it. |
| `--examples` | With `--serve-only`, populate the read-only copy with a lesson candidate, an improvement proposal and a sample project app with no grants. |
| `--keep`, `--out <dir>`, `--browser <exe>`, `--concurrency <n>` | Keep the workspaces; put screenshots and server logs in `<dir>`; use this Chrome or Edge; spec files at once (default 3; 2 on a machine with fewer than 4 CPUs). |

**A workspace as big and uneven as a real one:** 133 open tasks, 579 next steps, 64 proposals, 200 sessions, 34 active missions.
No test run builds it unasked. From `apps/control-plane`:

```bash
node --import tsx e2e/fixtures/e2e-workspace.ts lab <dir> [<scenario>...]
```

It prints the environment to start a dashboard with (`root` is its `DODD_HOME`). Take all of it: `DODD_SCHEDULER=0` keeps the
made-up jobs from really running, and some of them would ask Claude. A scenario makes one thing go wrong: `job-fails`,
`step-drifts`, `proposal-stale`, `release-waits`, `task-overdue`, `pack-breaks`. The same `E2E_NOW` gives the same files.
`scripts/lab-size.selftest.ts` reads every count and scenario back as the dashboard does; only next steps, which no page reads, are counted in the files.

A failing step saves a screenshot to `<tmp>/dodd-e2e/<run>/out` (the path is printed), and the
failure message names every violation it found.

**On GitHub instead of your machine.** `browser-specs.yml` runs only the specs you name, on any branch that has this
file, and keeps the pictures they take for 7 days:

```bash
gh workflow run browser-specs.yml --ref <branch> -f specs=outside-pictures,08-settings
gh run download <run> -n browser-specs -D <folder>
```

Most specs save a picture only when they fail. A spec saves one with `await shot("name")` in a `flow`, or with `page.screenshot` into the folder
`process.env.E2E_OUT`. A spec only for pictures goes on a throwaway branch, not into the pull request. The run is no
test of a pull request: only `ci` tests everything. But it does count on its commit. While it runs, and for good when it
failed, `evidence.mjs check` refuses that commit, and so does the council's PASS. So try things out on a branch with a
commit of its own, and look at the names twice before you start it on a pull request's last commit.

For screenshots run `node apps/control-plane/e2e/run.mjs --serve-only --examples`
from the checkout. Use the printed `ro` address for populated pages and `empty`
for the empty case. The runner prints the corresponding workspace paths.
The example generator requires an empty read-only run folder under the real
temporary root and creates its workspace exclusively. It verifies the queues
and the sample app before serving. If generation fails, stop and start a fresh
run. Never infer the newest run from a PID or wildcard, reuse another run's
root, or clear state after a directory change. Ctrl-C lets the runner clean
up its own copy. To test the generator alone, run
`node apps/control-plane/e2e/fixtures/examples.selftest.mjs`; CI runs it with the other
self-tests of the dashboard.

**The workspaces.** `full` has 3 projects and 16 tasks, owner questions (two with long answer
options, one copied from a real phone screenshot), 15 inbox notes, missions and roadmaps, lessons
and activation changes waiting, knowledge updates, Claude and Codex sessions, a pack with inbound
sources and a page, jobs with run history and log files (healthy, a failing streak, degraded,
manual, never run, off) and a project with long Windows paths. `empty` has only a config. Dates are
relative to `E2E_NOW` (default: now), so "due Friday" means the same on every run; specs assert
structure, never a relative word. The checkout folder is long on purpose (the pack page shows it).
Two `full` copies run: `ro` for read-only specs and `rw` for specs that write. A write spec uses
entities of its own, and each viewport its own entities, so reruns and the two viewports never
collide.

**Shared assertions** (`e2e/lib/assertions.mjs`; `e2e/specs/00-assertions-selftest.spec.mjs` runs each
against fixture pages that break exactly one rule and pages that keep it):

| Assertion | Rule |
| --- | --- |
| `expectNotClipped` | No visible text or control extends past the viewport or past an ancestor that hides overflow. A short strip or a table wrapper that scrolls sideways is fine; a tall region that overflows by accident is not (the Tasks board is allow-listed). |
| `expectReachable` | After every scroller is at its end, no control near the bottom of the screen is under a fixed or sticky bar, sheet or the tab bar. |
| `expectTargets` | Every control is at least 44px each way on the phone (a checkbox in a label counts as the label; inline links are exempt). |
| `expectDetailPattern` | A detail opens as an inspector (desktop: inside the viewport) or sheet (phone: a dialog filling the screen with focus inside), has a `?param=` URL, and closes on Escape (dropping the param) and on Back without leaving the page. |
| `expectSingleFrame` | A dialog is drawn once, with no second bordered box filling it. |
| `expectPersisted` | A write is still there after a reload. |

**The 17 cases**, each at 390x844 (touch, Android user agent) and 1440x900 (`layout.sweep` also at
768x1024 and 1024x768):

| # | Case | Covers |
| --- | --- | --- |
| 1 | `shell.nav` | Every rail or More link, Back and Forward, deep links, unknown ids, 404s |
| 2 | `capture.triage` | Capture, Inbox order, Process a note into a task |
| 3 | `tasks.crud` | Create task, edit, status, comment, the four views, the inspector |
| 4 | `tasks.from-roadmap` | A task from a step of a roadmap is the panel of the Tasks page |
| 6 | `review.knowledge`, `review.activation`, `review.lessons` | The confirm box, the write, and the item gone from the queue |
| 7 | `system.jobs` | The open job: run history with its logs, switch off and on, Run now |
| 8 | `settings` | Task settings (rename, manifest-backed fields, Save bar), a pack in Versions |
| 9 | `projects.hub` | Every hub tab |
| 10 | `missions.roadmaps` | The mission inspector and its title, roadmaps |
| 11 | `library`, `library.own-change`, `library.day` | The Library pages, an item beside the list; its own changes without a reload; days in the workspace's zone |
| 12 | `inbound.sessions` | Inbound Details, a session's inspector, Back |
| 13 | `palette` | Ctrl K, More, Search, query, Enter, Escape |
| 14 | `empty` | Every main route in the empty workspace, and capture |
| 15 | `layout.sweep` | 25 routes at four widths: clipping and reachability |
| 16 | `shell`, `shell.collapse`, `shell.bar` | Every old and new address (final address, h1 in the top bar, rail destination, tab), the rail and bar sizes, search and Capture, the trail, keys 1-7, the phone header and tabs, a detail page without tabs, More; the bar at 768 |
| 20 | `page.reads` | Opening a roadmap or a project sends only GET and changes no workspace file; its Refresh, and a failed one. Its own server and workspace |
| 25 | `pictures.click`, `pictures.look`, `pictures.enforce` | A picture from another website: no request before the click, one after it, on every page that renders Markdown, also with `DODD_CSP=enforce`; the look, a failure, the owner's own pictures. Its own servers and workspace |
| 27 | `page-kit.*` | What every list page does, on the kit's example page: address, count, states, focus, widths |
| 28 | `roadmaps.*` | The Roadmaps list, its refresh when a file changes, and a roadmap's question answered on Review. Its own server and workspace |
| 29 | `projects.*` | The Projects list: its numbers, order and states, the labels that are no project, and files that can't be read. Its own server and workspace |
| 30 | `tasks.list`, `tasks.phone`, `tasks.address`, `tasks.panel`, `tasks.groups`, `tasks.broken`, `tasks.widths`, `tasks.many` | The Tasks list: its counts, groups and links, the open task beside it with text that is not saved yet, files that can't be read, widths, and 461 tasks. Its own server and workspace |
| 31 | `record.*` | What every record of the kit does, on its example page: open and close, sheet, phone, keys, a window that changes its size, changes, typed text and leaving, its own page |
| 32 | `inbox.*` | The Inbox list: waiting, processed and archived notes, the open note and its actions, text that stays while the list changes, and files that can't be read. Its own server and workspace |
| 33 | `jobs.*` | The Jobs list: groups, states, schedules in the workspace's zone, old addresses, the read every minute with typed text, the switches, the scheduler's states, what can't be read, and Retry on a phone ten times. Its own server and workspace |
| 36 | `overview.*` | Overview: its numbers and where they lead, quiet, late and unread, changes that show without a reload, new entries, keys, widths, old addresses. Its own servers and workspaces |
| 37 | `library.*` | The Library list: filters, old addresses, Mark all read, the open document, typed text that is never lost, and files that can't be read. Its own server and workspace |
| 38 | `review.list` and the other `review.*` of that file | The Review queue, its panel and an item's own page: every kind read and decided, several rejected or declined at once and in part, a paused set shown and approved, changed or decided elsewhere while open, late answers, a double press, posting in public, failures, stores that can't be read, a file that can't be shown, the window and the phone. Its own servers and workspaces, and a stub for `gh` |

**Known failures.** A bug that exists today is a step wrapped in `bug("B01", title, fn, { on, reason })`
and listed by id in `e2e/known-bugs.json`. While the id is listed the step must fail (the run stays
green and prints `known failure B01: …`); when it starts to pass, the run fails with "B01 passes
now: remove it from known-bugs.json". So a fix PR removes its own ids from the file, and a bug
cannot come back unnoticed. `on` names the viewports where the bug exists (the step is required
elsewhere). `reason` is required: a regular expression for what the failure says while the bug
exists. A failure with another message (a selector that rotted, a changed word) fails the run with
"B07 fails for another reason", so a step cannot stay "known" after its page changed. The ids
B01 to B22 are those of the v0.52 bug hunt (a bug that is no longer reproduced has no step); B23 to
B25 were found by the sweep. Ids are never reused: a fixed id leaves the file and its step stays, now required.
A step that is not wrapped is required.

**Writing a spec.** A spec registers a flow with `flow(name, { server: "ro" | "rw" | "empty", kinds, parallel }, async ({ page, kind, phone, go, bug, write }) => { … })`
from `e2e/lib/spec.mjs`; it runs once per viewport, with a fresh browser context. Use `go(url)`
(it waits for hydration and for the page to stop growing, because many pages fetch in the browser),
roles and visible text over class names where the page offers them, and your own entities on `rw`.
Wrap a click that saves in `write(() => …)`: it waits for the server's answer to the write, so the next
step cannot navigate away mid-request. Wait on a condition (`eventually`, a locator), not a fixed sleep.
Run one file against a live server with `--serve-only`, then
`E2E_RO=<ro address> E2E_RW=<rw address> node --test e2e/specs/04-tasks-from-roadmap.spec.mjs`.

**Not covered.** A real phone (dynamic toolbar, `100vh`, safe areas, the on-screen keyboard),
Safari, Firefox, swipe gestures, loading skeletons and `error.tsx`, the horizontal strips that
cut words without a scroll cue (B16, B17, B18), Claude-job Run now (it costs tokens), and visual
fidelity to the design.

## Tab titles and icon

Each page sets its browser tab title from `apps/control-plane/lib/page-titles.ts`, page first and
then the product: "Work · Tasks · Dodd", "Review · Activation · Dodd". A page's view or open record is part of it
("Retry failed payouts · Work · Tasks · Dodd"; its id until the list has read it). A new page adds an entry there and exports it as its `metadata`;
`scripts/page-titles.selftest.ts` fails for a page without one. The tab icon is `app/icon.svg`, and
`/favicon.ico` redirects to it. A page that opens records without a server round trip (the
Tasks list, Missions, Sessions) renders `RecordTitle`, which rebuilds the title from the live address so
it names a record only while that record is open. A record's name or an id taken from the address is cut at
40 characters, and the error pages are titled "This page could not be shown · Dodd" and "Something went wrong · Dodd".

## Keyboard

The first Tab focuses “Skip to main content.” In the palette, Tab moves from the
search field to the results, arrow keys move the selection and Enter opens it.
Escape closes a dialog and returns focus to its opener when it remains on the page. On Android, Back closes
a dialog, a sheet or an open list of Dodd's own pages in the same way, the one on top first, and stays on the page.
Letter and number shortcuts work outside text fields and dialogs. They are on by default. The
"Single-key shortcuts" switch on System > Versions turns every one of them off in that browser (the
choice is kept in the browser's storage, key `dodd.shortcuts`); Ctrl K and Esc are not affected.

| Key | Where | Action |
| --- | --- | --- |
| Ctrl K / Cmd K | dashboard and palette | Open or close the palette. In the palette, `#` shows tasks only and `>` commands only. |
| `n` | global | Capture (the brain dump) |
| `1`-`7` | global | Go to the nth rail destination (Overview 1, Review 2, Projects 3, Work 4, Knowledge 5, Activity 6, System 7) |
| `j` / `k` | the lists of the page kit (`components/page/ListPage.tsx`: Tasks, Roadmaps, Projects, Feed, Library and the others, but not Providers, whose rows are no links), a roadmap's steps, Inbound | Next / previous row. A record that is open beside the list moves along |
| ↑ / ↓ | the same without Inbound, from a row or the title of the open record | The same |
| `/` | the lists of the page kit that have a search, a roadmap's steps | Focus search |
| `r` | Library | Refresh |
| `m` | Library | Mark the open report read or unread |
| Esc | Library | Close the document |
| `e` | Inbound | Archive or restore, then move to the next row |
| `o` / Enter | Inbound | Open the item in a new tab |
| Ctrl S | task notes, inbox editor | Save |
| Ctrl Enter | task comment | Send |
| Enter | Sessions filter | Full-text search; Esc clears it |

Dropdowns take arrow keys, Home and End, typeahead, Enter, Space and Esc. The date
picker takes the arrows (day and week), Page Up and Page Down (month), Enter, Space
and Esc. The time picker takes Up and Down in a column, Left and Right between the
hour and minute columns, Enter to set and Esc to close. While one of them has focus,
the global keys are off.

## Needs you rules

The brief (`GET /api/brief`) and the flags of Missions use them; no page lists them. From `lib/data/attention.ts`. Severity order is critical, then attention, then
notice; newest first within a severity.

| Id | Severity | When |
| --- | --- | --- |
| `job:X:stuck` | critical | The last run has been `running` for more than 30 minutes. |
| `job:X:failing` | critical | 3 or more failures in a row. |
| `job:X:failed` | critical | The last run failed. |
| `job:X:degraded` | attention | The last run succeeded but had blocked tool calls. |
| `job:X:late` | attention | A scheduled fire is overdue. |
| `job:X:never` | notice | Switched on, scheduled, never run. |
| `jobs:scheduler-off` | notice | The scheduler is off but jobs are switched on. |
| `question:<id>` | attention | An open question in the decisions queue. |
| `task:<id>:overdue` | attention | Past its due date. |
| `tasks:due-today` | notice | Tasks due today. |
| `tasks:ready-for-agent` | notice | Owner `ai`, a status in the `open` category, with a `## Brief`. |
| `sessions:untracked` | notice | Untracked interactive sessions in the last 7 days. |
| `lesson:<id>:recurred` | attention | A lesson's problem came back after the lesson was injected in that session. Opens the recurring lessons. |
| `lessons:candidates` | notice | Lesson candidates waiting in Review. |
| `lessons:approvals` | notice | Lesson changes waiting for approval. Opens Review > Lessons. |
| `lessons:errors` | notice | Lesson files that do not validate (left out of the hooks). |
| `reports:today` | notice | Unread reports dated today. |
| module rules | varies | For example the GitHub module's `review-requests`: pull requests awaiting your review. |

The rules about failing, failed, degraded and late runs apply only to jobs that
are scheduled here (`managedBy: jobs`) and switched on.

## HTTP API

All routes are under `/api`. Every method other than GET, HEAD and OPTIONS is a
write and goes through the local-only guard ([architecture.md](architecture.md)).
Ids are workspace-relative paths without `content/`, for example
`missions/2026-10-01-x/README.md`.

**Content**

| Route | Does |
| --- | --- |
| `GET /items?view&kind&job&status&tag&q` | List items with counts. |
| `GET /items/render?id=` | Rendered item. |
| `GET /items/preview?id=` | Hover card. |
| `POST /items/create` | Capture a typed item: `{kind, slug, title?, domain?}`. |
| `POST /items/move-inbox` | Turn an inbox note into a typed item: `{id, toKind, toSlug?, toDomain?}`. Its title, text and properties go along, and the note moves to `inbox/triaged/` (`archivedAs`) with `filed_as` and `filed_kind`. A note that can't be read is refused (409) and stays. `warning` in the answer: the item was made, but the note is still in the inbox. |
| `POST /missions/move` | Set a mission's `status:`. |
| `GET /search?q&limit` | Full-text search, at most 200 results. `only=ids` answers the ids of all results. |
| `GET /names?q&limit&kind` | Search by name across tasks, projects, missions, roadmaps, waiting reviews, Library items, lessons, jobs and sessions. Read only. Titles, keys, ids and slugs, never texts. Answers `{query, groups: [{kind, hits, total}], unread}`, the group of the best hit first; `limit` is per group (1 to 20, default 6). A hit is `{kind, id, title, hint, href, match}`, `match` marking the parts of the title and `hint` what stands beside it: a task's or project's key, a mission's or roadmap's project, what a waiting item or a lesson is in words, a Library item's path, a job's id, a session's source. Whole key or id first, then a title that starts with the text, word starts, anywhere in the title, then in a key or id; open before closed, then newest. Case and accents make no difference. The names are kept in memory and read again when their files change. What waits is the list the counts are made from (Inbound only as far as it was loaded before). What waits and the sessions are slow to read: once the last read is 30 seconds old, a question is answered from it and they are read again beside the answer. No page uses it yet. |
| `GET /tags` | Tags in use. |
| `GET /health/content` | The checks of Knowledge > Health, with their items. |
| `GET /health/problem?id=` | One of them, for its panel. |
| `GET /health/events` | An event stream: one message, at most every two seconds, after something under `content/` changed on disk. |
| `GET /views` | The views of `views.yaml`. |
| `GET /library/events` | An event stream: one message, at most every two seconds, after a document changed on disk. |
| `POST /library/events` | The next read looks at every file again: what Retry asks for. Writes nothing. |

**Reports**

| Route | Does |
| --- | --- |
| `GET /reports?filter=unread\|read&job&q` | List reports. |
| `POST /reports/read` | Set `reviewed` on a report. |
| `POST /bulk-read` | Mark reports read: `{ids}` exactly those, `{upToDate, job?}` every unread one up to a date. Answers `marked` and `failed`. |

**Inbox (brain dump)**

| Route | Does |
| --- | --- |
| `GET /inbox` | List notes: `{notes, skipped}`; `skipped` names files that could not be read. |
| `POST /inbox` | Capture a note: `{text, source?}`. |
| `GET /inbox/note?id=` | One note. |
| `PATCH /inbox/note` | Edit or rename a note: `{id, ifMtime, name?, title?, body?, fields?}`. A rename rewrites links in other documents. |
| `POST /inbox/triage` | Create tasks and move the note to `triaged/`. Answers `counts` (`inbox`, `openTasks`); the same note again returns its tasks with `repeated: true` and creates nothing. |
| `POST /inbox/archive` | Move the note to `triaged/` without tasks: `{noteId, reason}`. Answers `archivedAs`. |
| `POST /inbox/restore` | Move an archived note back into the Inbox: `{id}`, its place in `triaged/`. Answers `restored`. 409 for a note that became a task. |
| `GET /inbox/record?id=` | One note for the panel of the Inbox, by its address or its file, also an archived or processed one. |
| `GET /inbox/events` | An event stream: one message a moment after a note changed on disk. |
| `DELETE /inbox/note?id=` | Move a waiting or an archived note to the trash. |

**Inbound**

| Route | Does |
| --- | --- |
| `GET /inbound` | Every `page: inbound` source and its rows, each with its `task` or `null`. |
| `POST /inbound/archive` | Archive (done) or restore one row. |
| `POST /inbound/promote` | `{id, title?, project?}` with the row's `id`, the dashboard's own page only (403 `browser-only`). 201 `{task: {id, key, title, href}, created: true}`; 200 with `created: false` when the item has a task. 404 the item isn't loaded; 409 `reason: busy` while the task store is locked, `reason: unreadable` when the source, the tasks or their settings can't be read; 400 an id or a project that isn't valid. The project is the one sent, else the item's own when Dodd knows it, else the task settings' default, else none. |

**Tasks**

| Route | Does |
| --- | --- |
| `GET /tasks?status&owner&project&label&q&open=1` | List tasks. |
| `POST /tasks` | Create a task. `step` (`<roadmap>/<stream>:<step>`) also writes it into that roadmap step; one that has a task already is refused with 400 before anything is made, and `stepError` in the answer says that the task was made but the step not linked. |
| `GET /tasks/links` | The missions and the free roadmap steps a new task can be linked to. |
| `GET /tasks/:id` | One task. Optional `?ifUpdated=<revision>` returns 409 if the revision no longer matches. |
| `PATCH /tasks/:id` | Update fields, with `ifUpdated`. `null` clears a field. 409 returns the current task. |
| `DELETE /tasks/:id` | Move the task and its comments to the trash. |
| `GET /tasks/usage` | How the tasks use the settings: `statuses` and `priorities` (tasks per id, 0 included, open and closed), `unknownStatuses`, `unknownPriorities`, `unknownProjects` (`{label, open, total}`: labels that are no project), `withoutProject`, `broken` (task files that can't be read, in no other number) and `unread` (`{source, reason}`). See `docs/tasks-and-mcp.md`. |
| `GET /tasks/settings` | The task settings (with the file's `mtime` and the registered projects' `identityRevision`) and the folders a project can link to. |
| `PUT /tasks/settings` | Save them: `{settings, ifMtime, ifIdentity, remap?}`. `ifIdentity` is the `identityRevision` from the GET and is required. `remap` (`{statuses: {old: new}, priorities, projects}`) says where the tasks of a removed one go. Answers `moved` (tasks), `movedBy` (`{kind, from, to, count}` per status, priority and project move) and `notMoved` (`{id, reason, moves: [{kind, from, to}]}`: a save with the same `remap` moves them). A damaged `settings.yaml` is refused (400). 409 when the file changed, when a project manifest changed since the GET, or when `ifIdentity` is missing. |
| `GET /projects/<KEY>/assets/logo` | The project's logo, when the manifest names a usable one (404 otherwise); always with the sandbox policy above. |
| `PUT /projects/<KEY>` | Edit a project manifest's core metadata in place: `{patch, ifRevision}` (`name`, `status`, `kind`, `purpose`, `aliases`, `branding`, `ui.defaultTab`; `null` removes an optional field). Comments, untouched lines, a byte-order mark and the line ending survive; an `aliases` list that only grows is appended to in place. Only this project's file is written: another project's invalid file does not block the save and is named in `warnings`, but a new name or alias is refused (409, `reason: unreadable-identity`) while such a file's key cannot be read, and keys and aliases that can be read still count for the shadow check (`reason: shadow`). 409 `reason: stale` when the file changed since `ifRevision`, 422 `invalid`, 404 unknown key, 503 `busy` while another writer holds the lock. |
| `POST /tasks/projects` | Add a project: `{key, name, description?, link?, color?, dir?, dirs?}`. |
| `GET /tasks/trash` | Deleted tasks and notes. |
| `POST /tasks/trash` | Restore one: `{kind: "task" \| "note", id}`. |
| `POST /fs` | The path picker: `{op: "list", path?}` (a folder's sub-folders and files, and the places to start from; 403 outside the browsable places) or `{op: "stat", paths}` (folder, file, missing or outside). Names only. |
| `GET /tasks/:id/comments` | Comments. |
| `POST /tasks/:id/comments` | Add a comment. The author is "me" from the dashboard, else the `x-dodd-actor` header, else "api". |

**Sessions**

| Route | Does |
| --- | --- |
| `GET /sessions?agent&detail&filter&project&since&limit&all` | List an agent's sessions (`agent`: `claude`, the default, or `codex`), or one session's detail. |
| `POST /sessions/:id/track` | `{action: link\|create\|dismiss\|undismiss}`. |

**Jobs**

| Route | Does |
| --- | --- |
| `GET /jobs` | Jobs with their state. |
| `GET /jobs/:name?tail=N` | One job and its log tail. |
| `POST /jobs/:name/enabled` | `{enabled: true\|false\|null}`. `null` returns to the default. |
| `POST /jobs/:name/schedule` | `{cron: "..."\|null}`. |
| `POST /jobs/:name/trigger` | Run now. **A Claude job spends tokens.** Returns `ran: false` if another run holds the lock. |
| `GET /jobs/pause`, `POST /jobs/pause` | Read or set `scheduler.paused`. |
| `GET /workspace-config` | The config path and its error, if any. |

**Decisions**

| Route | Does |
| --- | --- |
| `GET /decisions?all=1` | List questions. |
| `POST /decisions` | Ask a question. |
| `POST /decisions/:id/answer` | Answer one. |
| `POST /decisions/:id/withdraw` | Withdraw one. |

**Other**

| Route | Does |
| --- | --- |
| `GET /projects/:key/settings`, `PUT /projects/:key/settings` | The settings form of a project of either kind, saved as one result (Project pages, above). The write takes only the dashboard page's own request. |
| `GET /projects/:key/source?id=` | One source of what agents are given of the project, in full, as its Context tab shows it. Only a source that this project may see. Read only. |
| `GET /review/history` | Everything decided in Review, newest first, in pages (Review, above). Read only. |
| `GET /review/queue` | Everything that waits for the owner in one list, each item with the calls that decide it (Review, above). Read only. |
| `GET /review/record?id=` | One item as the panel shows it: its text as HTML, its files and the revision that a decision is bound to. Read only. |
| `POST /review/reject-several` | Rejects 1 to 50 lesson candidates and ideas with one reason, each on its own (Review, above). Only from the dashboard's own page. |
| `POST /review/ask-for-changes` | Keeps the owner's note with a lesson candidate, an idea or a knowledge update that waits; it decides nothing (Review, above). Only from the dashboard's own page. |
| `GET /ties` | What waits for you and which agents work, per project, mission and roadmap step; `?project`, `?mission` or `?roadmap` (Ties, above). Changes no file of yours; reading the roadmaps removes presence records older than a day, as other readers of the agents do. |
| `GET /inbound` | The Inbound feed. |
| `POST /inbound/archive` | Archive or restore a row. The answer carries `previous`, the entry it replaced; a restore that sends it back writes it again (Undo). |
| `POST /inbound/promote` | Make a task from one item, or answer with the one it has (Inbound, above). Only from the dashboard's own page. |
| `GET /ci` | The cached CI tree, if a module writes one. |
| `GET /lessons` | Lessons with rung, 14-day injections and recurrences; pending and recently decided candidates; the escalation report. |
| `POST /lessons/candidates` | `{ cid, action }`: `accept` (with `edits`: id, title, summary, category, severity, prompt, tools, portable), `merge` (with `into`), `reject` (with an optional `note`, the reason), `admit` (offer a held-back candidate over the weekly budget). 400 with the validation errors when the lesson would not validate. Optional `expected`, for `merge` with `expectedInto`: the digests it was shown with; 409 with `reason` when the stored one differs (Review, above). |
| `GET /lesson?id=` | One lesson in full, for its panel: its text, numbers, recurrences and sources. Not under `/lessons/`, where every name is a lesson's. |
| `POST /lessons/:id` | `{ action: "verify" }` sets `last_verified` to today; `{ action: "escalate", rung: 4 \| 5 }` sets `always: true` or `guard: ask`. |
| `GET /activity?days&kinds&limit` | Activity events. |
| `GET /brief[?format=json]` | The short brief that the MCP `dodd_brief` returns, at most 3000 characters (the MCP server passes it on unchanged). Sections shrink in turn instead of the end being cut; sources the dashboard could not read are named as unknown. |

Two routes have no caller in the UI: `GET /pulse` (an older aggregate) and
`GET /reports/render`.
