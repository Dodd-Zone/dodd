# Dashboard

What every page shares is on this page: who may call the dashboard, its frame and look, the keys, the rules of Needs you and the HTTP API.
Each page has a file of its own in [dashboard/](dashboard/README.md); the list is under [Pages](#pages).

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
destinations, always in this order, then Feedback, the owner (`identity.name`) and "Instance: <name>"
(`instance.name`, left out when it is not set) at the foot. It is built from `@dodd/ui` parts
(`RailNav.tsx`, `app/styles/dodd-rail.css`), has no page rows and draws no key boxes.
- **Overview** (`/`): how the work and the workspace are doing. See [Overview](#overview-).
- **Review** (`/review`): what waits for your decision, with a count beside it as an
  amber tag ("–" when it could not be read; a screen reader hears "3 waiting for a decision"). Its tabs are Waiting and History. See
  [Review](#review-review).
- **Projects** (`/projects`): the list and each project's page.
- **Work**: Tasks, Missions, Roadmaps, Inbox and Inbound. Work opens Tasks
  (Missions when Tasks is hidden).
- **Knowledge**: Library (`/library`), Lessons and Health (`/library/<section>`).
- **Activity**: Sessions (`/sessions`) and Feed (`/activity`).
- **System**: Jobs (`/system`), Versions and updates (`/system?tab=versions`: the core and
  every installed pack), Providers (`/system?tab=providers`) and Feedback (`/system?tab=feedback`). A pack's own pages
  (`/packs/<pack>/<page>`) mark System too.
- The rail follows the address: a mission's page marks Work, whatever project it
  belongs to.
- **Old addresses.** An address that moved is one row in `lib/redirects.mjs`: `/pulse` leads to Jobs, `/status` and `/packs` to
  Versions and updates. A row can wait for a page file, so it holds only while that page is there, or once it is gone. What stands in the
  query of an old address gets its new name from `lib/old-addresses.ts`.
- `display.pages` hides workspace pages from the tabs and the search box
  ([configuration.md](configuration.md)); their addresses still work.
- Keys `1`-`7` open the destinations: Overview 1, Review 2, Projects 3, Work 4,
  Knowledge 5, Activity 6, System 7.
- The button at the foot collapses the menu to its icons. Every entry then shows its name as a
  tooltip and keeps it for a screen reader. The choice is one word in the cookie `dodd.rail`
  (`lib/rail-cookie.ts`), so the first HTML already has the right width; staging and the real
  dashboard on one PC share it.

**Top bar** (`app/styles/dodd-topbar.css`, component sheet 0009). One bar on every page: the page's title with
one line beside it, then "Search everything" with Ctrl K ([the palette](dashboard/command-palette.md)) and [Capture](dashboard/capture.md)
(as `n` does). A page's `PageHeading` gives the title and the line; the shell draws them in the bar (`TopBar.tsx`,
`PageTitle`). A page that is one of its destination's tabs (`/tasks`, `/library/lessons`) is titled
with the destination (Work, Knowledge). Another page (`/tasks/settings`) keeps its own title, and the page of a record (a project, a
mission) draws its title itself, below its trail. Before the page hydrates, the bar shows the
destination's name and the h1 stays in the page for screen readers. A title or line that does not fit
is cut and shows its whole text as a tooltip. At 1024px and below search shows its icon and Ctrl K.

**Tabs.** Under the title on Review, Work, Knowledge, Activity and System: the
destination's pages as links, the current one underlined in emerald. Waiting has the number of the menu, Inbox the notes that wait, Inbound its
open records and Versions and updates the releases that wait; no number is shown for 0 or one that can't be read. It is the same number as on the page.
A project brings its own tabs in the same place and look (`.dodd-tabs`). Going from tab to tab replaces the entry in the
browser's history ([page-kit.md](dashboard/page-kit.md#tabs-and-back)).

**Trail.** A page inside another one (a project, a mission, a roadmap, a task's own page, a pack's page, Task settings) has the pages above it, outermost first,
as links over its title (`Trail.tsx`) in place of the destination's tabs, so such a page needs no "Back to …" link of its own. Where the page
draws its title itself, the last level is the page's own name. In a window of 1024px or
less, everything after the second page shortens to "…". Where the row is too short, the first levels keep their whole text and the long titles share the rest.

**Phone (760px and below; `app/styles/dodd-phone.css`, component sheet 0009).** No rail. The top bar is
the page header and draws no search or capture: the mark at the left, the title and its context line at
the right. A long title wraps; the context line is one line. On a page with a trail Back takes the
place of the mark: it returns to the page before when that was one of the dashboard's, else to the page above
(`lib/page-back.ts`). A record that is open from a list fills the page, with Back to its list. The
tabs are one scrolling row, 44px high, with a fade at its end; a page with a trail has none. A tab bar is fixed to the bottom over the safe area:
Overview, Review (with the same count), Capture, Work and More, and
every page ends with room for it. More (a sheet, frame 0069) has the destinations that are
not tabs (Projects, Knowledge, Activity and System), then Task settings (when Tasks is shown),
Search and Feedback. A destination's own pages are its tabs, and a pack's pages are reached from System > Versions and updates.

**One frame.** Every page pads itself with the same two values (`--frame-px`, `--frame-pt`, in
`app/styles/page-frame.css`: 28px sides and 14px top, 16px sides on a phone), so the title sits
in the same place on every page. List pages stay left-aligned and stop growing at
1720px (`--frame-max`), including the open record.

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
- **Parts.** What a page is drawn with comes from the component library, `@dodd/ui` (`packages/ui`): buttons, fields, pickers, rows, tags, states,
  charts, dialogs and sheets, each with its CSS and its examples there. How lists, records, forms and tabs are put together is
  [the page kit](dashboard/page-kit.md). `components/ui/` holds what belongs to the dashboard: `PageHeading` (`PageFrame.tsx`), `TabStrip`,
  `RefreshControl`, `RenderedDocument`, and pieces from before the library (`Button`, `Field`, `Inspector`, `LineDiff`, `StatusTag`,
  `StateBlocks`; `components/primitives/` and `components/register/` too). Those are used by the older pages under Review, by the tables
  of module sources and by the error pages. New code takes the library's.
- **Loading and errors.** Page-level loading is `PageLoading`, or the skeleton that a list page names. `app/error.tsx` is the error boundary
  inside the shell: a page that throws
  shows it instead of Next's default page (digest only, never the message), with
  Try again (it refreshes the route's server render, then resets; `reset()` alone
  re-renders the failed response) and a link to Overview. `app/global-error.tsx` covers
  the layout itself; its Try again reloads the page.
- **Icons** are those of `@dodd/ui`, and an original line set in `components/ui/Icon.tsx`. Icons are muted
  unless a component gives them a status color.
- **Controls.** Links use the text color with an accent underline. Dropdowns, dates and times are the pickers of
  `@dodd/ui`, never the browser's; a field that suggests is its Combobox, not a `<datalist>`. A control is 44px high on a phone and under a finger.
- **Dialogs.** A confirmation or a notice opens the dashboard's own dialog
  (`components/shell/AppDialog.tsx`, `askConfirm` / `showNotice`), never the
  browser's `confirm()` or `alert()`. Every dialog (the palette, Capture, Feedback
  and these) keeps Tab inside it, closes on Escape and gives focus back to the
  control that opened it (`lib/use-modal-focus.ts`, or the library's `Dialog`). One that comes up while the reader types
  takes the focus itself, not a button, so the next space or Enter doesn't answer it unread.
- **One history contract for records** (`lib/use-detail-param.ts`). Every open record is in the
  address: `/tasks?task=`, `/inbox?note=`, `/missions?mission=`, `/review?item=`, `/library?item=`,
  `/sessions?session=`, `/system?job=`, `/system?tab=versions&pack=`, `/system?tab=feedback&report=`,
  `/library/lessons?lesson=`, `/library/health?problem=`, `/inbound?record=`, and `?task=` on a roadmap. Opening one from
  the list adds a history entry, so Back (a phone's back gesture) closes it, also when the
  first choice is made with the arrow keys; switching to another
  record replaces it, so one Back still returns to the list. The ✕ and Escape go
  back to the page of the dashboard you came from: the list, or the page whose link opened the record. They stay on the page and only drop
  the record when the entry before is the
  same page with anything else in its address (a filter or search changed while the record
  was open is kept), after a deep link, in a new tab, after another site, and in a browser
  without the Navigation API, so closing never leaves the dashboard. The page you land on
  is read again, so a delete or a status change made just before closing shows, unless the
  dashboard doesn't answer or is a newer build: Next would then load the whole page anew, and
  what was typed would be gone.
- **One way to keep filters in the address** (`lib/filter-params.ts`). A page describes its
  parameters once and reads and writes them through the module: several values are comma
  separated, `project=none` is the unfiled tasks, a default is left out, an unknown value is
  dropped (a list and the Feed keep it: nothing answers to it, and they say so), and a change replaces the address (no history entry) and keeps the open record.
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
- **Narrow screens.** Under 760px a list's rows are cards, a table of a module drops its columns marked `optional`
  (`components/primitives/table.tsx`), and long titles wrap, so no page scrolls sideways.

## Pages

| Page | Address | What its file describes |
| --- | --- | --- |
| Overview | `/` | [Below](#overview-), and the newer points in [overview.md](dashboard/overview.md) |
| Review | `/review` | [Below](#review-review), its History in [review.md](dashboard/review.md), and [Activation](#activation-reviewactivation) |
| Projects | `/projects` | [projects.md](dashboard/projects.md): the list, "Add project", how a project stands |
| A project | `/projects/<KEY>` | [project.md](dashboard/project.md): header, tabs, Context, Settings, reports and apps |
| Tasks | `/tasks` | [tasks.md](dashboard/tasks.md): list, board, an open task, "Create task", work scopes |
| Task settings | `/tasks/settings` | [task-settings.md](dashboard/task-settings.md) |
| Missions | `/missions`, `/missions/<slug>` | [missions.md](dashboard/missions.md) |
| Roadmaps | `/roadmaps`, `/roadmaps/<slug>` | [roadmaps.md](dashboard/roadmaps.md) |
| Inbox | `/inbox` | [inbox.md](dashboard/inbox.md) |
| Inbound | `/inbound` | [inbound.md](dashboard/inbound.md) |
| Library | `/library` | [library.md](dashboard/library.md): the list and the open document |
| Lessons | `/library/lessons` | [lessons.md](dashboard/lessons.md) |
| Health | `/library/health` | [health.md](dashboard/health.md) |
| Sessions | `/sessions` | [sessions.md](dashboard/sessions.md) |
| Feed | `/activity` | [feed.md](dashboard/feed.md), with its API |
| Jobs | `/system` | [jobs.md](dashboard/jobs.md), with the schedules of other tools |
| Versions and updates | `/system?tab=versions` | [versions.md](dashboard/versions.md) |
| Providers | `/system?tab=providers` | [providers.md](dashboard/providers.md) |
| Feedback | `/system?tab=feedback` | [feedback.md](dashboard/feedback.md): the reports, and the dialog that writes one |
| A page of a pack | `/packs/<pack>/<page>` | [pack-pages.md](dashboard/pack-pages.md) |

What several pages share: [the page kit](dashboard/page-kit.md) (lists, their records, forms, tabs and Back), [Capture](dashboard/capture.md),
[the command palette](dashboard/command-palette.md) and [the phone's home screen](dashboard/phone.md). How the dashboard is tested ("Every state
of a page", "Acceptance runner", "End-to-end suite"): [tests.md](dashboard/tests.md).

**Versions and updates** is where a release is installed: what Update now does, in which order, and what can stop it stands in
[versions.md](dashboard/versions.md#an-update).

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

**History** (`?tab=history`) lists what was decided, of every kind: [review.md](dashboard/review.md).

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
kind, in one list, newest first: answered and withdrawn questions,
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
  approved with the same click, for a question answered or withdrawn by a click in the dashboard, and for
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
and roadmap step, for the pages that show it (Missions, a mission, a project, Roadmaps). `?project=<key>`,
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

## Tab titles and icon

Each page sets its browser tab title from `apps/control-plane/lib/page-titles.ts`, page first and
then the product: "Work · Tasks · Dodd", "Review · Activation · Dodd". A page's view or open record is part of it
("Retry failed payouts · Work · Tasks · Dodd"; its id until the list has read it). The open tab of a project leads in the same way
("Tasks · Payments platform · Projects · Dodd"). The own page of a mission, a task or a Library item brings its title with it (`recordMeta`), and `<RecordTitle own={id} />` leaves it there until the record is read. A new page adds an entry there and exports it as its `metadata`;
`scripts/page-titles.selftest.ts` fails for a page without one. An Inbound record is "Record" until it is read, and a session "Session", also while it can't be read. One that isn't there is "Record not found" or "Session not found": their ids are no names. The tab icon is `app/icon.svg`, and
`/favicon.ico` redirects to it. A page that opens records without a server round trip (the
Tasks list, Missions, Sessions) renders `RecordTitle`, which rebuilds the title from the live address so
it names a record only while that record is open. A record's name or an id taken from the address is cut at
40 characters, and the error pages are titled "This page could not be shown · Dodd" and "Something went wrong · Dodd".

## Keyboard

The first Tab focuses “Skip to main content.” Escape closes a dialog and returns focus to its opener when it remains on the page. On Android, Back closes
a dialog, a sheet or an open list of Dodd's own pages in the same way, the one on top first, and stays on the page
(in a browser that has `CloseWatcher`, as Chrome does).
Letter and number shortcuts work outside text fields and dialogs. They are on by default. The switch
"Single-key shortcuts" in the dialog **Keyboard shortcuts** (`?`, or from the palette) turns every one of them off in that browser (the
choice is kept in the browser's storage, key `dodd.shortcuts`); Ctrl K and Esc are not affected. What the palette's own keys do:
[command-palette.md](dashboard/command-palette.md).

| Key | Where | Action |
| --- | --- | --- |
| Ctrl K / Cmd K | dashboard and palette | Open or close the palette. In the palette, `#` shows tasks only and `>` commands only. |
| `?` | global | The list of the keys, with their switch |
| `n` | global | [Capture](dashboard/capture.md) |
| `1`-`7` | global | Go to the nth destination (Overview 1, Review 2, Projects 3, Work 4, Knowledge 5, Activity 6, System 7) |
| `j` / `k` | the lists of the page kit (but not Providers, whose rows are no links), a roadmap's steps, the board | Next / previous row. A record that is open beside the list moves along |
| ↑ / ↓ | the same without the board, from a row or the title of the open record | The same |
| `/` | the lists of the page kit that have a search, a roadmap's steps | Focus search |
| Enter | a row | Open it |
| Esc | an open record | Close it |
| `r` | Library | Refresh |
| `m` | Library | Mark the open report read or unread |
| `e` | Inbound | Archive or restore the open record; it stays open |
| `o` | Inbound | Open the open record at its source |
| Ctrl S | task notes, a note of the Inbox, the note of a job | Save |
| Ctrl Enter | Capture, Feedback, Create task, a task's comment | Send, or create the task |

Dropdowns take arrow keys, Home and End, typeahead, Enter, Space and Esc. The date
picker takes the arrows (day and week), Page Up and Page Down (month), Enter, Space
and Esc. The time picker takes Up and Down in a column, Left and Right between the
hour and minute columns, Enter to set and Esc to close. While one of them has focus,
the global keys are off.

## Needs you rules

The brief (`GET /api/brief`, `dodd_brief`) names what they find; no page lists them. From `lib/data/attention.ts`. Severity order is critical, then attention, then
notice; newest first within a severity.

| Id | Severity | When |
| --- | --- | --- |
| `job:X:stuck` | critical | The last run has been `running` for more than 30 minutes. |
| `job:X:failing` | critical | 3 or more failures in a row, until a later run ends well or is skipped. |
| `job:X:failed` | critical | The last run failed, and it is not `failing`. |
| `job:X:degraded` | attention | The last run succeeded but had blocked tool calls. |
| `job:X:late` | attention | A scheduled fire is overdue. |
| `job:X:never` | notice | Switched on, scheduled, never run. |
| `jobs:scheduler-off` | notice | The scheduler is off but jobs are switched on. |
| `releases:…` | notice | Releases of the core or a pack that are newer than this install, all in one. |
| `question:<id>` | attention | An open question in the decisions queue. |
| `task:<id>:broken` | attention | A task file that can't be read. |
| `task:<id>:overdue` | attention | Past its due date. |
| `tasks:due-today` | notice | Tasks due today. |
| `tasks:ready-for-agent` | notice | Owner `ai`, a status in the `open` category, with a `## Brief`. |
| `sessions:untracked` | notice | Untracked interactive sessions in the last 7 days. |
| `lesson:<id>:recurred` | attention | A lesson's problem came back after the lesson was injected in that session. Opens the recurring lessons. |
| `lessons:candidates` | notice | Lesson candidates waiting in Review. |
| `lessons:paused` | attention | No approved set of lessons on this machine, or its record is damaged. |
| `lessons:approvals` | notice | Lesson changes waiting for approval. Opens Review, Kind: Lesson change. |
| `lessons:errors` | notice | Lesson files that do not validate (left out of the hooks). |
| `lessons:intake-errors` | notice | Session logs or reports that the last intake could not read. |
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
| `GET /items/render?id=` | One item as HTML. No page asks it. |
| `GET /items/preview?id=` | Hover card. |
| `POST /items/create` | Make a typed item: `{kind, slug, title?, domain?}`. No page asks it: the Inbox makes one from a note. |
| `POST /items/move-inbox` | Turn an inbox note into a typed item: `{id, toKind, toSlug?, toDomain?}`. Its title, text and properties go along, and the note moves to `inbox/triaged/` (`archivedAs`) with `filed_as` and `filed_kind`. A note that can't be read is refused (409) and stays. `warning` in the answer: the item was made, but the note is still in the inbox. |
| `POST /missions/move` | Set a mission's `status:`. 409 when `fromStatus` is another one by now. |
| `GET /missions/record?id=`, `GET /missions/full?id=` | One mission for its panel, and for its own page. |
| `GET /search?q&limit` | Full-text search, at most 200 results. `only=ids` answers the ids of all results. |
| `GET /names?q&limit&kind` | Search by name across tasks, projects, missions, roadmaps, waiting reviews, Library items, lessons, jobs and sessions. Read only. Titles, keys, ids and slugs, never texts. Answers `{query, groups: [{kind, hits, total}], unread}`, the group of the best hit first; `limit` is per group (1 to 20, default 6). A hit is `{kind, id, title, hint, href, match}`, `match` marking the parts of the title and `hint` what stands beside it: a task's or project's key, a mission's or roadmap's project, what a waiting item or a lesson is in words, a Library item's path, a job's id, a session's source. Whole key or id first, then a title that starts with the text, word starts, anywhere in the title, then in a key or id; open before closed, then newest. Case and accents make no difference. The names are kept in memory and read again when their files change. What waits is the list the counts are made from (Inbound only as far as it was loaded before). What waits and the sessions are slow to read: once the last read is 30 seconds old, a question is answered from it and they are read again beside the answer. The palette asks it. |
| `GET /tags` | Tags in use. |
| `GET /health?scope=web` | Whether the dashboard, its scheduler and the shared MCP answer, with their version (`scope=web`: without asking the MCP). |
| `GET /health/content` | The checks of Knowledge > Health, with their items. |
| `GET /health/problem?id=` | One of them, for its panel. |
| `GET /health/events` | An event stream: one message, at most every two seconds, after something under `content/` changed on disk. |
| `GET /views` | The views of `views.yaml`. |
| `GET /library/record?id=`, `GET /library/picture?id=` | One document, and a picture beside it ([library.md](dashboard/library.md)). |
| `GET /library/events` | An event stream: one message, at most every two seconds, after a document changed on disk. |
| `POST /library/events` | The next read looks at every file again: what Retry asks for. Writes nothing. |

**Reports**

| Route | Does |
| --- | --- |
| `GET /reports?filter=unread\|read&job&q` | List reports. |
| `GET /reports/render?id=` | One report as HTML. No page asks it. |
| `POST /reports/read` | Set `reviewed` on a report: only a Markdown report inside the reports folder. |
| `POST /bulk-read` | Mark reports read: `{ids}` exactly those, `{upToDate, job?}` every unread one up to a date. The rule of `POST /reports/read` holds here, too. Answers `marked` and `failed`. |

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
| `GET /inbound/record?id=` | One record for its panel (`<source>:<key>`). |
| `POST /inbound/archive` | Archive or restore a row. The answer carries `previous`, the entry it replaced; a restore that sends it back writes it again (Undo). |
| `POST /inbound/promote` | `{id, title?, project?}` with the row's `id`, the dashboard's own page only (403 `browser-only`). 201 `{task: {id, key, title, href}, created: true}`; 200 with `created: false` when the item has a task. 404 the item isn't loaded; 409 `reason: busy` while the task store is locked, `reason: unreadable` when the source, the tasks or their settings can't be read; 400 an id or a project that isn't valid. The project is the one sent, else the item's own when Dodd knows it, else the task settings' default, else none. |

**Tasks**

| Route | Does |
| --- | --- |
| `GET /tasks?status&owner&project&label&q&open=1` | List tasks. |
| `POST /tasks` | Create a task. `step` (`<roadmap>/<stream>:<step>`) also writes it into that roadmap step; one that has a task already is refused with 400 before anything is made, and `stepError` in the answer says that the task was made but the step not linked. |
| `GET /tasks/links` | The missions and the free roadmap steps a new task can be linked to. |
| `GET /tasks/record?id=` | One task for its panel. |
| `GET /tasks/:id/sessions` | The title of each session of the task and where it ran, for the list in the open task. |
| `GET /tasks/:id` | One task. Optional `?ifUpdated=<revision>` returns 409 if the revision no longer matches. |
| `PATCH /tasks/:id` | Update fields, with `ifUpdated`. `null` clears a field. 409 returns the current task. |
| `DELETE /tasks/:id` | Move the task and its comments to the trash. |
| `GET /tasks/usage` | How the tasks use the settings: `statuses` and `priorities` (tasks per id, 0 included, open and closed), `unknownStatuses`, `unknownPriorities`, `unknownProjects` (`{label, open, total}`: labels that are no project), `withoutProject`, `broken` (task files that can't be read, in no other number) and `unread` (`{source, reason}`). See `docs/tasks-and-mcp.md`. |
| `GET /tasks/settings` | The task settings (with the file's `mtime` and the registered projects' `identityRevision`) and the folders a project can link to. |
| `PUT /tasks/settings` | Save them: `{settings, ifMtime, ifIdentity, remap?}`. `ifIdentity` is the `identityRevision` from the GET and is required. `remap` (`{statuses: {old: new}, priorities, projects}`) says where the tasks of a removed one go. Answers `moved` (tasks), `movedBy` (`{kind, from, to, count}` per status, priority and project move) and `notMoved` (`{id, reason, moves: [{kind, from, to}]}`: a save with the same `remap` moves them). A damaged `settings.yaml` is refused (400). 409 when the file changed, when a project manifest changed since the GET, or when `ifIdentity` is missing. |
| `GET /projects/<KEY>/assets/logo` | The project's logo, when the manifest names a usable one (404 otherwise); always with the sandbox policy of "Branding" in [project.md](dashboard/project.md). |
| `PUT /projects/<KEY>` | Edit a project manifest's core metadata in place: `{patch, ifRevision}` (`name`, `status`, `kind`, `purpose`, `aliases`, `branding`, `ui.defaultTab`; `null` removes an optional field). Comments, untouched lines, a byte-order mark and the line ending survive; an `aliases` list that only grows is appended to in place. Only this project's file is written: another project's invalid file does not block the save and is named in `warnings`, but a new name or alias is refused (409, `reason: unreadable-identity`) while such a file's key cannot be read, and keys and aliases that can be read still count for the shadow check (`reason: shadow`). 409 `reason: stale` when the file changed since `ifRevision`, 422 `invalid`, 404 unknown key, 503 `busy` while another writer holds the lock. |
| `POST /tasks/projects` | Add a project: `{key, name, description?, link?, color?, dir?, dirs?}`. |
| `GET /tasks/trash` | Deleted tasks and notes. |
| `POST /tasks/trash` | Restore one: `{kind: "task" \| "note", id}`. |
| `POST /fs` | The path picker: `{op: "list", path?}` (a folder's sub-folders and files, and the places to start from; 403 outside the browsable places), `{op: "stat", paths}` (folder, file, missing or outside) or `{op: "reveal", path}` (show a file of the workspace in the file manager). Names only. |
| `GET /tasks/:id/comments` | Comments. |
| `POST /tasks/:id/comments` | Add a comment. The author is "me" from the dashboard, else the `x-dodd-actor` header, else "api". |

**Sessions**

| Route | Does |
| --- | --- |
| `GET /sessions/list?q&where&project&status&by&before&limit` | One list over the sessions of Claude Code, Codex, T3 Code and the jobs, newest first ([sessions.md](dashboard/sessions.md)). |
| `GET /sessions/record?id=` | One session for its panel (`<where>:<id>`). |
| `GET /sessions?agent&detail&filter&project&since&limit&all` | List an agent's sessions (`agent`: `claude`, the default, or `codex`), or one session's detail. |
| `POST /sessions/:id/track` | `{action: link\|create\|dismiss\|undismiss}`. |

**Jobs**

| Route | Does |
| --- | --- |
| `GET /jobs` | Jobs with their state. |
| `GET /jobs/facts` | Of each job: whether it fails, since when it is on, the tokens of its last run and what runs it. Read only. |
| `GET /jobs/outside` | The schedules that Claude Code, Codex and T3 Code keep. Read only. |
| `GET /jobs/record?id=` | One job, or one of those schedules, for its panel. |
| `GET /jobs/:name?tail=N&run=<id>` | One job with its last 20 runs, and the end of the log of its latest run or of that one. |
| `GET /jobs/:name/log?run=<id>&from=<byte>` | A part of the log of a recorded run. |
| `POST /jobs/:name/enabled` | `{enabled: true\|false\|null}`. `null` returns to the default. |
| `POST /jobs/:name/schedule` | `{cron: "..."\|null, timezone?}`. `null` returns to the definition's schedule. |
| `POST /jobs/:name/note` | `{note: "..."\|null, before?}`. `before` is what stood there when the typing began: another note is not replaced. |
| `POST /jobs/:name/trigger` | Run now. **A Claude job spends tokens.** Returns `ran: false` if another run holds the lock. |
| `GET /jobs/pause`, `POST /jobs/pause` | Read or set `scheduler.paused`. |
| `GET /workspace-config` | The config path and its error, if any. |

**Decisions**

| Route | Does |
| --- | --- |
| `GET /decisions?all=1` | List the open questions, with `all=1` the others too. `not_read` names those whose files can't be read (`id` and a fixed `reason`, without a path); it is absent when there are none. |
| `POST /decisions` | Ask a question. |
| `POST /decisions/:id/answer` | Answer one. |
| `POST /decisions/:id/withdraw` | Withdraw one. |

**Other**

| Route | Does |
| --- | --- |
| `GET /projects/:key/settings`, `PUT /projects/:key/settings` | The settings form of a project of either kind, saved as one result ([project.md](dashboard/project.md)). The write takes only the dashboard page's own request. |
| `GET /projects/:key/source?id=` | One source of what agents are given of the project, in full, as its Context tab shows it. Only a source that this project may see. Read only. |
| `POST /projects/:key/feeds` | Fetch the feeds of the project's Overview again: its **Refresh**. Only from the dashboard's own page. |
| `GET /projects/:key/worktrees?limit` | The project's worktrees, as an installed pack's scan has them. Read only. |
| `GET /projects/:key/documents/:tab`, `/projects/:key/app/capabilities`, `…/app/grants`, `…/app/actions` | The reports and the app of a project ([project-hub.md](project-hub.md)). |
| `GET /project-context`, `GET /knowledge-updates`, `POST /knowledge-updates` | What agents are given of a project, and the updates of it ([project-context.md](project-context.md)). |
| `GET /roadmaps?slug`, `POST /roadmaps/pr-status` | The roadmaps, and **Refresh** of a roadmap's pull requests ([roadmaps.md](dashboard/roadmaps.md)). |
| `GET /counts` | The [shared counts](tasks-and-mcp.md#shared-counts). A source that can't be read is named in `unread`. Read only. |
| `GET /feed` | What changed, newest first ([feed.md](dashboard/feed.md)). Read only. |
| `/feedback` | The feedback reports ([feedback.md](dashboard/feedback.md)). |
| `GET /versions/record?id=`, `GET /install/history`, `GET /install/update`, `POST /install/update`, `DELETE /install/update` | A row of Versions and updates, the update history, Update now, and clearing the message of the last update ([versions.md](dashboard/versions.md)). |
| `POST /packs/:id/enabled` | `{enabled}`: turn a pack on or off on this machine. Only from the dashboard's own page. |
| `GET /activation`, `POST /activation` | What Dodd delivers and its approval ([activation.md](activation.md)). |
| `GET /review/history` | Everything decided in Review, newest first, in pages (Review, above). Read only. |
| `GET /review/queue` | Everything that waits for the owner in one list, each item with the calls that decide it (Review, above). Read only. |
| `GET /review/record?id=` | One item as the panel shows it: its text as HTML, its files and the revision that a decision is bound to. Read only. |
| `POST /review/reject-several` | Rejects 1 to 50 lesson candidates and ideas with one reason, each on its own (Review, above). Only from the dashboard's own page. |
| `POST /review/ask-for-changes` | Keeps the owner's note with a lesson candidate, an idea or a knowledge update that waits; it decides nothing (Review, above). Only from the dashboard's own page. |
| `POST /proposals` | Decides one idea, `{ cid, action }`: preview or open its issue, make a task or a lesson candidate of it, merge, reject, or mark it as done (Review, above). |
| `GET /ties` | What waits for you and which agents work, per project, mission and roadmap step; `?project`, `?mission` or `?roadmap` (Ties, above). Changes no file of yours; reading the roadmaps removes presence records older than a day, as other readers of the agents do. |
| `GET /lessons` | Lessons with rung, 14-day injections and recurrences; pending and recently decided candidates; the escalation report. |
| `POST /lessons/candidates` | `{ cid, action }`: `accept` (with `edits`: id, title, summary, category, severity, prompt, tools, portable), `merge` (with `into`), `reject` (with an optional `note`, the reason), `admit` (offer a held-back candidate over the weekly budget). 400 with the validation errors when the lesson would not validate. Optional `expected`, for `merge` with `expectedInto`: the digests it was shown with; 409 with `reason` when the stored one differs (Review, above). |
| `GET /lesson?id=` | One lesson in full, for its panel: its text, numbers, recurrences and sources. Not under `/lessons/`, where every name is a lesson's. |
| `POST /lessons/:id` | `{ action: "verify" }` sets `last_verified` to today; `{ action: "escalate", rung: 4 \| 5 }` sets `always: true` or `guard: ask`. |
| `GET /activity?days&kinds&limit` | Activity events. |
| `GET /brief[?format=json]` | The short brief that the MCP `dodd_brief` returns, at most 3000 characters (the MCP server passes it on unchanged). Sections shrink in turn instead of the end being cut; sources the dashboard could not read are named as unknown. |
| `…/events` of `/feed`, `/inbox`, `/missions`, `/overview`, `/projects` and `/roadmaps` | Event streams: one message after what the page shows changed on disk. |
| `GET /pulse` | An older aggregate. No page asks it. |
