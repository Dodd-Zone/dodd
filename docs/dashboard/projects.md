# Projects `/projects`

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

<!-- WAVE: to be merged into the text above -->

# Projects: what waits, and what can't be read

This text belongs to [Projects](../dashboard.md#projects-projects-projectskey) and is put together with it before the
release. Until then it counts where the two differ: the list says what is **waiting** for you, not only its decisions.

**Waiting** is the shared counter's number, the one the project's page shows as **Waiting on me**: everything that waits in
Review for that project, not only questions. The task numbers are those of Tasks.

- "3+" means that something could only be read in part, so at least 3 wait. The numbers of tasks say it too, while a task
  file of the project can't be read. What belongs to no project (Inbound, lessons, feedback reports, an update of a project
  that was removed, the set of approved skills) or to another one (its task, its question, its app) adds no "+".
- A number that can't be read is a dash, never 0: the counter or the tasks can't be read, or none was found while something
  that could hold one can't be read (a knowledge update, an approval, a roadmap, or a question that this project could have
  asked).
- A damaged record of approvals concerns the projects that have an app, or whose app or check the record or the open
  requests still name. If an approved app's folder was removed and the damage took its name, too, its project says 0.
- A question that can't be read is named above the list with its file. It concerns the project of the task that asked it,
  or every project when the file can't say.

**How a project stands.** *Needs attention*: something waits for you or a task is overdue. *On track*: a task is due today, or
something changed today or yesterday. *Quiet*: everything else. *Unknown*: something that can't be read could change the
answer, also a mission or a session log, which is named above the list. A session log concerns the project of its mission; a
task, a question or a mission whose own file can't say whose it is concerns every project, and so do a damaged file of a
roadmap and a damaged knowledge update. A paused or archived project shows
that word.

The Overview, this list and the project's page say the same state and the same numbers, because all three take them from
`listedProject` in `lib/pages/projects.ts`; `scripts/project-one-state.selftest.ts` compares them. The Overview shows the first
six projects in which something is overdue, due today or waiting, in the order of **Sort: Attention**.

Under **Sort: Attention** each waiting item counts 3, an overdue task 2 and one due today 1; equal projects stand by their
last change.

**The old Project context address.** `/library/project-context?project=<x>` leads to that project's Context tab. `<x>` is
taken as Dodd 0.65.0 took it: the key in any case, the name, or a former key or other alias (with or without `@`). The
search, the open source and the way it is shown come along. A word that no project goes by, or that two share, opens "No
project called “x”", also a label that only old tasks carry. Without `?project=` the address leads to the Projects list.

## Add project

**Add project** (`components/projects/AddProject.tsx`) is the dialog of the list of projects: name, key
(suggested from the name), description and folder. It writes the project into `content/tasks/settings.yaml` (`POST /api/tasks/projects`);
after it the settings of the new project open. A key or a name that already names another project is refused,
also when only a `project.yaml` has it. What is typed stays in the browser until the project is made or discarded.
Its other folders are set in its Settings tab ([task-settings.md](task-settings.md)).

The button is there before the page is: `components/page/use-opened-early.ts` opens the dialog when the page has come, on this page and
for "Create task" on Tasks.

A long description takes at most two lines in the list.
