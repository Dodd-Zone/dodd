# Tasks `/tasks`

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
