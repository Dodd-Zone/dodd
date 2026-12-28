# A project's page `/projects/<KEY>`

A header, a row of number cards and one open tab. The header has the key, the name, how the project stands, its last change and its repositories, each with **Copy path** for the
folder on this computer. Each number card leads to what it counts. "–" means it can't be read, "9+" that a part is missing, and a line under the header names the source.

| Tab | What it has |
| --- | --- |
| Overview | The project's own numbers (`ui.widgets`), active missions and roadmaps, the last changed tasks, the agents at work, worktrees (with a pack) |
| Tasks, Missions, Roadmaps | The same lists as the pages of that name, only this project |
| Context | What agents are told about the project: sources, purpose, updates that wait, related projects ([project-context.md](../project-context.md)) |
| Settings | Name, status, logo and colour, the tab to open with, folders on this computer, App access |
| Reports, App | The project's own pages ([project-hub.md](../project-hub.md)) |

- **Tabs and Back:** changing a tab adds nothing to the browser's history: Back leads to where you opened the project.
- **A task or mission opens beside its list,** on a phone in its place. The address names it: `?tab=tasks&task=<id>`, `?tab=missions&mission=<slug>`.
- **A tab without content still opens** and says why, with the way on: a report whose file is missing, an app that waits for approval or that is damaged. While another version of an app waits,
  the approved one stays.
- **An unknown `?tab=`** opens the Overview and says so. The same for a `ui.defaultTab` that can't be shown.
- **Taken ids:** `missions`, `roadmaps`, `context` and `configuration` in `ui.nav[]` get "-page" behind them, until you give the page another id.
- **"The report doesn't get your presses":** a browser sometimes sends presses past a frame. The page starts the frame anew by itself; when that doesn't help, reload.

## Reports

A line above a report has its path, its last change and, in a fold, its size and hash. When the file changes while it is open, a line offers **Show it**. A report runs no script of its own. A link to
an `http:` address or a file isn't opened; the page says what to do.

## Settings

One form with one **Save**. `GET` and `PUT /api/projects/<KEY>/settings` work for a project with a `project.yaml` (`kind: "file"`) and for one that is only in the task settings
(`kind: "settings"`); the form says which fields each can store, and a `revision` guards against changes made elsewhere (409).
A comment on a line of `project.yaml` that you change can be lost.

- **Folders on this computer:** `PATCH` with `{ revision, repo, add, remove }` changes `.dodd/machine.yaml`, not `project.yaml`.
- **Branding:** `accent` colours markers and borders of the project's content only, never text or status. `logo` is a file in the project folder, not a link.
- **App access:** what the app may do ([project-hub.md](../project-hub.md#app-access)).

## Add a tab

A tab is a folder `app/projects/[key]/tabs/<tab>/` and one line in `tabs/table.ts`. Its `index.ts` gives id, name, `load` (what it reads) and `Content`, or `List` for a list page
(`lib/pages/project-tab.ts`). `load` runs only while the tab is open. The page itself draws loading, a failed read, missing parts and errors.
