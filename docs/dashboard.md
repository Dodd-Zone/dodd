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
- **Overview** (`/`): how the work and the workspace are doing. See [overview.md](dashboard/overview.md).
- **Review** (`/review`): what waits for your decision, with a count beside it as an
  amber tag ("–" when it could not be read; a screen reader hears "3 waiting for a decision"). Its tabs are Waiting and History. See
  [review.md](dashboard/review.md).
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
  `RenderedDocument`, and pieces from before the library, some in `components/primitives/`. New code takes the library's.
- **Loading and errors.** Page-level loading is `PageLoading`, or the skeleton that a list page names. A page that throws shows
  `app/error.tsx` inside the shell instead of Next's default page: an alert with "Dodd could not show this page.", what to do, **Retry** (it
  refreshes the route's server render, then resets; `reset()` alone re-renders the failed response) and **Go to Overview**. The fold
  **Details** has the message, its reference in the dashboard's log, the page, the version and the time, and **Copy details** to add them
  to a Feedback report. The message ends at the first thing in it that can be told as a file, an address or other data
  (`lib/error-details.ts`). A name written like a plain word can stay, so the fold says to read them before you hand them on.
  `app/global-error.tsx` covers the layout itself with the same parts (`components/shell/ErrorFrame.tsx`). Its Retry reloads the page, and
  it can be read and used without the dashboard's styles. It says to copy the details before you restart Dodd.
- **While Dodd isn't answering**, the open page stays. A press on a link, Refresh or Retry brings the message "Dodd isn't answering. If it
  doesn't come back in a minute, start Dodd again.", with **Retry**; where something is typed and not saved, it says that this is still here. Dodd is asked
  every 3 seconds. When it is back, the message goes, and the page that was asked for opens; where somebody has begun to write meanwhile, or has
  written on after "Discard changes" or answered a later question with "Keep editing", that page stays instead. A record that was opened meanwhile is read then, too. A dashboard that only takes longer than 3 seconds is "slow to answer" for the
  first minute. During an update or a restart from Versions and updates the message says that, for a restart up to two minutes after that page was
  left. If another build of Dodd answers while something typed is not saved, the page says that it loads again once that is saved or closed. An error page keeps its details, too, and asks again
  only when Retry or "Go to Overview" is pressed. The sentence is in `components/page/away.ts`, the waiting in `components/page/page-asks.ts`.
- **An unknown address** is named in one sentence with a link to Overview (`app/not-found.tsx`). `/work`, `/knowledge` and `/overview` open
  what the menu opens under these names.
- **Printing** a page, or saving it as a PDF, gives the whole text, dark on white, without the menu, the toolbars and the buttons. An open
  record or document prints in place of the list behind it.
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
  (the board) must be `position: relative`, so absolutely positioned text in it
  (`.sr-only`) is clipped by it instead of stretching the page.
- **Phone height.** The phone's scroll container is `100dvh` tall (`100vh` as the fallback), so
  Android Chrome's address bar cannot push the last rows under the tab bar, and the viewport is
  `viewport-fit=cover`, so the safe-area insets apply (`.app` pads left and right for a landscape notch).
- **Text contrast.** Every text color passes WCAG AA on every surface. `--fg-faint`
  is the faintest text color; `--fg-4` is for lines and fills only.
- **Narrow screens.** Under 760px a list's rows are cards, also those of a module's source, and long titles wrap, so no page scrolls sideways.

## Pages

| Page | Address | What its file describes |
| --- | --- | --- |
| Overview | `/` | [overview.md](dashboard/overview.md) |
| Review | `/review` | [review.md](dashboard/review.md): what waits, what was decided, and both as data |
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

## Tab titles and icon

Each page sets its browser tab title from `apps/control-plane/lib/page-titles.ts`, page first and
then the product: "Work · Tasks · Dodd", "Review · History · Dodd". A page's view or open record is part of it
("Retry failed payouts · Work · Tasks · Dodd"; its id until the list has read it). The open tab of a project leads in the same way
("Tasks · Payments platform · Projects · Dodd"). The own page of a mission, a task or a Library item brings its title with it (`recordMeta`), and `<RecordTitle own={id} />` leaves it there until the record is read. A new page adds an entry there and exports it as its `metadata`;
`scripts/page-titles.selftest.ts` fails for a page without one. An Inbound record is "Record" until it is read, and a session "Session", also while it can't be read. A record that isn't there says so in place of its address: "Lesson not found", "Record not found", "Task not found". Only the own page of a mission or a Library document keeps the name from its address. The tab icon is `app/icon.svg`, and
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
| `j` / `k` | the lists of the page kit, a roadmap's steps, the board | Next / previous row. A record that is open beside the list moves along |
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
| `GET /items/preview?id=` | The card of a link in an open document: title, kind, status, date and the start of its text. |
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
| `GET /library/events` | An event stream: one message, at most every two seconds, after a document or the task settings changed on disk. |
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
| `PATCH /tasks/:id` | Update fields, with `ifUpdated` and `ifValues` (what the caller saw in the fields it changes: an edit of the file by hand leaves `updated` as it was). `null` clears a field. 409 returns the current task. |
| `DELETE /tasks/:id` | Move the task and its comments to the trash. |
| `GET /tasks/usage` | How the tasks use the settings: `statuses` and `priorities` (tasks per id, 0 included, open and closed), `unknownStatuses`, `unknownPriorities`, `unknownProjects` (`{label, open, total}`: labels that are no project), `withoutProject`, `broken` (task files that can't be read, in no other number) and `unread` (`{source, reason}`). See `docs/tasks-and-mcp.md`. |
| `GET /tasks/settings` | The task settings (with the file's `mtime` and the registered projects' `identityRevision`) and the folders a project can link to. |
| `PUT /tasks/settings` | Save them: `{settings, ifMtime, ifIdentity, remap?}`. `ifIdentity` is the `identityRevision` from the GET and is required. `remap` (`{statuses: {old: new}, priorities, projects}`) says where the tasks of a removed one go. Answers `moved` (tasks), `movedBy` (`{kind, from, to, count}` per status, priority and project move) and `notMoved` (`{id, reason, moves: [{kind, from, to}]}`: a save with the same `remap` moves them). `unlisted` says why the tasks could not be listed after the save: it is saved, and `notMoved` is not known. A damaged `settings.yaml` is refused (400). 409 when the file changed, when a project manifest changed since the GET, or when `ifIdentity` is missing. |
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
| `GET /review/history` | Everything decided in Review, newest first, in pages of at most 100 ([review.md](dashboard/review.md#the-history-as-data)). Read only. The tab reads the same list in one go. |
| `GET /review/history/record?id=` | One decision as the panel shows it, its texts as HTML. Read only. |
| `GET /review/queue` | Everything that waits for the owner in one list, each item with the calls that decide it ([review.md](dashboard/review.md#what-waits-as-data)). Read only. |
| `GET /review/record?id=` | One item as the panel shows it: its text as HTML, its files and the revision that a decision is bound to. Read only. |
| `POST /review/reject-several` | Rejects 1 to 50 lesson candidates and ideas with one reason, each on its own ([review.md](dashboard/review.md#decisions-as-data)). Only from the dashboard's own page. |
| `POST /review/ask-for-changes` | Keeps the owner's note with a lesson candidate, an idea or a knowledge update that waits; it decides nothing ([review.md](dashboard/review.md#decisions-as-data)). Only from the dashboard's own page. |
| `POST /proposals` | Decides one idea, `{ cid, action }`: preview or open its issue, make a task or a lesson candidate of it, merge, reject, or mark it as done ([review.md](dashboard/review.md#history)). |
| `GET /ties` | What waits for you and which agents work, per project, mission and roadmap step; `?project`, `?mission` or `?roadmap` ([review.md](dashboard/review.md#ties)). Changes no file of yours; reading the roadmaps removes presence records older than a day, as other readers of the agents do. |
| `GET /lessons` | Lessons with rung, 14-day injections and recurrences; pending and recently decided candidates; the escalation report. |
| `POST /lessons/candidates` | `{ cid, action }`: `accept` (with `edits`: id, title, summary, category, severity, prompt, tools, portable), `merge` (with `into`), `reject` (with an optional `note`, the reason), `admit` (offer a held-back candidate over the weekly budget). 400 with the validation errors when the lesson would not validate. Optional `expected`, for `merge` with `expectedInto`: the digests it was shown with; 409 with `reason` when the stored one differs ([review.md](dashboard/review.md#decisions-as-data)). |
| `GET /lesson?id=` | One lesson in full, for its panel: its text, numbers, recurrences and sources. Not under `/lessons/`, where every name is a lesson's. |
| `POST /lessons/:id` | `{ action: "verify" }` sets `last_verified` to today; `{ action: "escalate", rung: 4 \| 5 }` sets `always: true` or `guard: ask`. |
| `GET /activity?days&kinds&limit` | Activity events. |
| `GET /brief[?format=json]` | The short brief that the MCP `dodd_brief` returns, at most 3000 characters (the MCP server passes it on unchanged). Sections shrink in turn instead of the end being cut; sources the dashboard could not read are named as unknown. |
| `…/events` of `/feed`, `/inbox`, `/missions`, `/overview`, `/projects` and `/roadmaps` | Event streams: one message after what the page shows changed on disk. A page follows its stream only while it is seen, and is read again when it comes back. |
| `GET /pulse` | An older aggregate. No page asks it. |
