# A project's page: its own tabs

This text belongs to [A project](../dashboard.md#projects-projects-projectskey) and is put together with it before the
release. Until then it counts where the two differ.

**The tabs and Back.** A change of tab replaces the entry in the browser's history: Back leads from any tab to where the project was
opened. The number cards that lead to a tab and the "All …" links do the same, and so does a link in a report or app to another tab; **Waiting on me** leads to Review and adds an entry.

**The numbers on a phone.** On every tab beside the Overview the four numbers stand in one line, each with its label and its
number only, so the tab starts higher. A note that says why a number is short stays. The Overview keeps the whole cards.

**Context** finds the documents that name the project by the head of each file. The dashboard keeps these heads from one opening
to the next and reads again only a file that shows a change, in its content, its rights or its size, or that is another file
(`lib/data/context-heads.ts`); every opening still looks
at every such file, so a new, removed or changed one is there at once.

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
arrow at its end. An app's own link to a task leaves the project, as before.

**A tab opens also when it has nothing to show**, and says why in its own place, with the way on:

| Tab | What stands there |
| --- | --- |
| Report, its file is missing | "This report file is missing: <path>", with Retry |
| Report, too large, linked or not readable | "<name> can't be shown", the reason in a fold, with Retry |
| App, its folder can't be looked into now | the App tab stays, and its approved version goes on |
| App, not approved | "Waiting for approval", with a link to its item in Review |
| App, no approval was ever made on this PC | "Activation is paused on this machine. No skill, check or app is approved here yet.", with a link to Review |
| App, damaged or not valid | that it doesn't run, with a link to its item in Review |
| App, another version waits | the approved version, under a line that says so |
| App, its folder can't be read now | the approved version, under a line that nobody can tell whether another one waits |

An app may write only after a press in its frame. The browser reports a very quick first press a few milliseconds after the
app's request; the request is refused then, and a message asks to press again.

These are the words of App access on the Settings tab (`closedApp` in `lib/project-access.ts`).

**The tab a project opens with** (`ui.defaultTab`): when it can't be shown now, or there is none of that name, the Overview
opens and says so.

**Ids that Dodd took later.** `missions`, `roadmaps`, `context` and `configuration` were free for a project's own pages up to
0.65. A page in `ui.nav[]` with such an id keeps its label and stands under the id with "-page" behind it;
`ui.defaultTab` with that name leads to it, an address with `?tab=missions` to Dodd's own tab. The page says so until
project.yaml has another id, and Settings offers it as the tab to open with, under its own label. An HTML file in the project's folder that isn't in `ui.nav[]` takes its id from its name:
`missions.html` stands under `missions-2`, `ui.defaultTab` leads to it too, and another file name gives it another id.
`overview`, `tasks`, `settings`, `access` and `app` were never free.

**A report** has a line over it with its name and path, when it changed, and in a fold its size and hash; **Reload** loads it
anew. The line and the report are always from the same version of the file; a change shows when the page is read again. A report
is as tall as what is in it; an app, and a report with styles that use its window (`100vh`), has the height of the browser's window and scrolls inside. How reports and apps are isolated: [project-hub.md](../project-hub.md).

**Settings** keeps what is typed and not saved in this browser until it is saved or discarded, also on another page and after
a reload. Nothing asks before leaving.
