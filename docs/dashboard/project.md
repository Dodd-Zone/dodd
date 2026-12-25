# A project's page `/projects/<KEY>`

`/projects/<KEY>` is the project's page (frame `0051`): the trail "Projects › KEY", a header, and one open tab.
The header holds the key, the name, how the project stands (by the rule of the [list](projects.md)), its last change, its repositories, each
with **Copy path** for its folder on this PC (`.dodd/machine.yaml`), and four numbers from the shared counter: **Open**,
**Overdue**, **Waiting on me** and **Done this week** (finished tasks of the last seven days, today among them, against the
seven before; a dropped task isn't done). Each number leads to what it counts. One that can't be read is "–", one that
misses a part has a plus ("9+"), and an alert under the header names the source. The header stays while the tabs change.
On a phone they are whole cards on the Overview. On every other tab they stand in one line, each with its label and its number only, so the
tab starts higher; a note that says why a number is short stays.

The tabs are Overview, Tasks, Missions, Roadmaps, Context and Settings, then the project's own: its reports
(`ui.nav[]`, then other `*.html` in the folder or its `views/`) and **App** when `app/view.yaml` exists. Left and Right go along the
tabs, Enter opens one. An entry of `ui.nav[]` whose id is
taken, or not valid, is named. An unknown key is a 404 with a link to all projects; a project whose file can't be read says so, and is
not called gone; when that happens while its page is open, the page stays under that message
(`ProjectKeeper`). Reading a page changes nothing under `content/` or `.dodd/`: a feed widget shows its cached value and how long ago it was fetched, and only its **Refresh** button fetches it again. How reports and apps are isolated, their
routes and the bridge: [project-hub.md](../project-hub.md).

**The tabs and Back.** A change of tab replaces the entry in the browser's history: Back leads from any tab to where the project was
opened. The number cards that lead to a tab and the "All …" links do the same, and so does a link in a report or app to another tab; **Waiting on me** leads to Review and adds an entry.

**Overview** (`tabs/overview/`) has, on the left, the project's facts (its `ui.widgets`, only when it has any), its active missions with
their checkpoints, the progress of its active roadmaps and the tasks that changed last; on the right the agents that work on it
now, its worktrees (only with a pack that gives [worktree facts](../modules-and-packs.md#worktree-facts); each row copies
its path) and the last eight events. On a phone it is one column: facts, missions, roadmaps, agents, worktrees, tasks,
activity. Each part is read by itself, and a source that can't be read is named in its own part only.

**Context** (`?tab=context`, frame `0052`, spec 6.7; `/library/project-context` leads there) shows what agents are
given of the project: its sources, shared and its own, with a search in them; its purpose; the knowledge updates that wait or
were decided; and related projects. A source opens in the panel beside them, formatted or raw. It uses the same scoped
knowledge service as MCP and `/api/project-context`, and changes nothing: agents propose, and Review decides. The page's
loader is `app/projects/[key]/tabs/context/load.ts` over `lib/data/project-context.ts`; the panel reads
`GET /api/projects/<KEY>/source?id=`.
Agents propose, and only the page's own click applies (`/api/knowledge-updates`); nothing here starts an agent. See
[project-context.md](../project-context.md).

**Context** finds the documents that name the project by the head of each file. The dashboard keeps these heads from one opening
to the next and reads again only a file that shows a change, in its content, its rights or its size, or that is another file
(`lib/data/context-heads.ts`); every opening still looks
at every such file, so a new, removed or changed one is there at once.

**A proposed update** is decided in Review (`/review?item=update:<KEY>/<id>`, [review.md](review.md#knowledge-updates)); `/review/updates` and
`/library/project-context/updates` lead there.

**Tasks, Missions and Roadmaps** are the lists of the pages of the same name, with this project and without its filter: the same
search, filters, orders and rows, and "N of M" counts inside the project (`TaskRows`, `MissionRows`, `RoadmapsList`, each with
`project`). Tasks has the board and **Create task**, too, with this project chosen; it has no groups until "Group by" is chosen in
the menu. The address keeps what is chosen: `?tab=tasks&owner=me&view=board`. **Open in Tasks**, "Open in Missions" and "Open in
Roadmaps" lead to the page of all projects with the same filters and `project=<KEY>`. A file that can't be read and may be this
project's is named above the rows. A mission that names no project counts for the one whose `link` in the task settings is that
mission. A task whose text was begun on the page of one project stays with that project in the form when
the form is opened on the page of another one.

**"1 waiting" at a mission** on the Overview opens that item in Review; with several, it opens the mission, which names each. An
idea or a lesson from a session belongs to a mission and to no project, so Review with this project as its filter doesn't show it.

**A task or a mission opens beside the tab** it is pressed in, on Overview, Tasks and Missions (`components/projects/ProjectRecords.tsx`),
and on a phone in its place. The address names it: `?tab=missions&mission=<slug>`, `?tab=tasks&task=<id>`. In an open mission its
tasks and checkpoints open in the same place, and in an open task its mission; one takes the place of the other in the history, so one
Back leads to the tab: to the row that was pressed, or, after a step from one record to the next, to the row of the one that was open
last, if it has one. With a record open a change of tab takes the record's entry, and Back then leads to the
tab before it. **Open full page** leads to the record's own page, whose trail names the project, and Back from there to the tab with
its filters. Beside the tab the record ends where the window does, also while the project's header is in view
(`components/projects/use-room-above.ts`), and scrolls by itself.

Roadmaps, items of Review, sessions, jobs, notes, documents and other projects keep their own pages. A row that leads to one has an
arrow at its end. An app's own link to a task leaves the project.

**A tab opens also when it has nothing to show**, and says why in its own place, with the way on:

| Tab | What stands there |
| --- | --- |
| Report, its file is missing | "This report file is missing: <path>", with Retry |
| Report, too large, linked or not readable | "<name> can't be shown", the reason in a fold, with Retry |
| App, its folder can't be looked into now | the App tab stays, and its approved version goes on |
| App, not approved | "Waiting for approval", with a link to its item in Review |
| App, no approval was ever made on this computer | "This app waits for your approval", and that the first approval is for all skills, checks and apps together, with a link to Review |
| App, the record of the approvals is damaged | that it doesn't run and why, with a link to Review |
| App, damaged or not valid | that it doesn't run, with a link to its item in Review |
| App, another version waits | the approved version, under a line that says so |
| App, its folder can't be read now | the approved version, under a line that nobody can tell whether another one waits |

What the table says of an app are the words of App access on the Settings tab (`closedApp` in `lib/project-access.ts`).

Now and then a browser sends the presses to the page and not into the frame of a report or an app. The page starts such a frame anew by
itself, unless you have used it already. When that doesn't help, or can't be done, it says "The report doesn't get your presses. Reload the page to use it.", with **Reload the page**
([project-hub.md](../project-hub.md)).

An app may write only after a press in its frame. The browser reports a very quick first press a few milliseconds after the
app's request; the request is refused then, and a message asks to press again.

**A link that leads nowhere** (`lib/refused-link.ts`): a plain `http:` address, which Dodd doesn't open, is shown with a button to copy it. For a
page of Dodd that a report or app may not lead to, and for a link to a file or to anything else, a message says what to do. The frame sends no
address of a file, unless the link names it from the root (`/docs/plan.md`).

**A tab that isn't there** (an address with another `?tab=`): the Overview opens and says so. A project whose `project.yaml` is in an older
form can have no tabs of its own; the same line says that too, in the words of Settings.

**The tab a project opens with** (`ui.defaultTab`): when it can't be shown now, or there is none of that name, the Overview
opens and says so. Settings is never that tab.

**Ids that Dodd took later.** `missions`, `roadmaps`, `context` and `configuration` were free for a project's own pages up to
0.65. A page in `ui.nav[]` with such an id keeps its label and stands under the id with "-page" behind it;
`ui.defaultTab` with that name leads to it, an address with `?tab=missions` to Dodd's own tab. The page says so until
project.yaml has another id, and Settings offers it as the tab to open with, under its own label. An HTML file in the project's folder that isn't in `ui.nav[]` takes its id from its name:
`missions.html` stands under `missions-2`, `ui.defaultTab` leads to it too, and another file name gives it another id.
`overview`, `tasks`, `settings`, `access` and `app` were never free.

**A report** has a line over it with its name and path, when it changed, and in a fold its size and hash; **Reload** loads it
anew. The line and the report are always from the same version of the file. When the file changes while the report is open, a line above it says
that there is a newer version, with **Show it**; the report you read is not replaced by itself. Show it and Reload keep the page where it is, and
the folds that you opened or closed in the report stay so ([project-hub.md](../project-hub.md), `folds`). While Dodd isn't answering, both wait and
the report stays. When the file goes missing or can't be shown, the open report stays, under a line that says so. A report
is as tall as what is in it; an app, and a report with styles that use its window (`100vh`), has the height of the browser's window and scrolls inside. How reports and apps are isolated: [project-hub.md](../project-hub.md).

**A page that Dodd renews** names the script that makes it (`renew` in `ui.nav[]`, [project-hub.md](../project-hub.md#pages-that-dodd-renews)).
Over such a page stands "Renewed 12 minutes ago", or "Not renewed yet" (or that this can't be read), with **Change when**, which leads to its row in Settings, and
**Refresh** in the place of Reload (`tabs/custom/Renewal.tsx`). Refresh runs the script, says "Renewing…" meanwhile, and then shows the new page without
loading the tab again. When the run fails, the old page stays, one sentence says why, and what the script printed is in a fold below.
With "Every … minutes" the line also says "every 30 minutes"; what the scheduler renews while the page is open waits behind **Show it**, like any
newer version. The time is that of the last run that made the page, not of the last try. There is no Refresh, and a line says why, while the
script waits for your approval (with a link to its item in Review), when it can't run, and with "Never". Any other page has
none of this and keeps Reload.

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
`useProjectPage()` gives the time of the page, who works on the project and what waits in it, `refresh` for a press, and `changed`, which reads
the page again when nobody pressed anything and waits while the dashboard is away. What is typed in a
tab is guarded with `useLeaveGuard(what, "tab")`; `["tab", "item"]` when it belongs to one record of the tab.

**Settings (`?tab=settings`, frame `0053`; `?tab=configuration` leads there).** One column of sections with one Save for all of
them, for every kind of project: identity (key, name, description, one more name), lifecycle (the status, and what it
does), branding (logo and colour) and presentation (the tab it opens with; the widgets are only shown). What is
changed says so at its field and in the Save bar ("2 unsaved changes: description, default tab"), and stays in this browser until it is
saved or discarded, also on another page and after a reload; leaving asks nothing. A project that is only
in the task settings has the fields that they can store, and **Remove project**: it goes out of the task settings, and its tasks go to
the project that is chosen, or to none. What is only shown: the project's folder and its repositories with Copy path, and what is wrong with a
folder ("folder missing"). A project without a `project.yaml` has **Folders**, too, where each change is saved at once. With a
`project.yaml`, its section has a path field for the folder of each repository on this computer (**Folder of core on this
computer**; a project without repositories has **Folders of this project on this computer**), also saved at once. It is written to
the private `.dodd/machine.yaml`, and a session in that folder then belongs to the project. `logo` is a picture of the owner's device; Dodd names its file. **App access** (`#pj-access`,
[project-hub.md](../project-hub.md#app-access)), where `?tab=access` leads, saves each press by itself. **Own pages** (`#pj-pages`), only with a page
that Dodd renews, has a row for each: **Every … minutes** (5 to 10080, with its own **Save**), **Only on refresh** (the first value) or **Never**; these two are saved at once. The choice is for this computer. `kind` and `fonts` are changed in `project.yaml`.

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
named in the Save bar, which offers Keep mine and Discard mine; after Keep mine, Save replaces it. What is saved now stands under the field until then.
While a `project.yaml` that can't be read may own a settings entry, the entry is shown with `editable: []` and
the file named in `unread`. While any project file or the settings file can't be read, names and aliases can't change
(another project may be in it), and `unread` names the file. A save that would make another project disappear is
refused, and so is any change of a `project.yaml` written between braces or of a settings file that isn't UTF-8.
Aliases sent in another order change nothing. A comment on the changed line itself can be lost, and a description
over several lines isn't possible on an entry written in one line (`{…}`).
Only the dashboard page's own request may write.

**The folder on this computer** (`PATCH /api/projects/<KEY>/settings`, a project with a `project.yaml`). The form of such a
project also gives `local`: `revision` of `.dodd/machine.yaml` and `dirs`, the folders bound to the project as a whole (absent while
the file can't be read). The request is `{ revision, repo, add, remove }`: `repo` is an id of `repos`, or `null` for `dirs`. `add`
is a whole path of an existing folder, not on a network share. One change is one patch: the other lines of the file keep their
bytes. A changed file is 409 `reason: "changed"`, and nothing is written. A path in a folder of two projects finds neither, so a
folder that is another project's, lies inside one or lies around one (compared by real path) is refused with that project's name, and so
is a folder that another repository of the same project has; a repository inside another one's folder of the same project is allowed.
A folder that can't be set is 422 with a sentence, and on the page the chosen path stays in its field with **Retry**. While
`.dodd/machine.yaml` can't be read, the section says so and offers no field. Only the dashboard page's own request may write. In
Claude Code and Antigravity the lessons hook also blocks an agent's tool call that writes the file. A process that forges the
browser headers, and a Codex session's direct write, are accepted gaps, as for the pack switch
([modules-and-packs.md](../modules-and-packs.md)).

**Branding** is per field: the Carbon defaults first, then the project's `branding`, with no third layer.
`accent` becomes `--project-accent` on the project's content region only: it colours markers and borders,
never text, status colours, the rail or any Review control. `logo` is a path inside the project folder (no
link in any component, up to 256 KB, typed by its first bytes as PNG, JPEG, WebP, GIF or SVG) and is shown
only through `<img>`, served by `GET /api/projects/<KEY>/assets/logo` with `Content-Security-Policy:
sandbox; default-src 'none'`, `nosniff` and `Cross-Origin-Resource-Policy: same-origin`, so an SVG opened
directly cannot run script. `fonts.display|body|mono` may name a font the dashboard ships (Space Grotesk,
Inter, JetBrains Mono) or a generic family; anything else falls back. A field that cannot be used falls
back alone and Settings says so under Branding; branding never fails a page.
