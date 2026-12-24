# Task settings `/tasks/settings`

"Task settings" under More on the Tasks page, and in the phone's More. The page edits the statuses, the priorities and the default project of `content/tasks/settings.yaml`
([tasks-and-mcp.md](../tasks-and-mcp.md)), and under them is the trash.

- **One Save** for the three. What is typed stays while the page is read again, while a save is slow or fails, and after a Restore. It is
  kept in this browser until you save or discard it: another page, closing the tab or a reload asks nothing and loses nothing.
- **A change from elsewhere:** if it is in another part, your save goes in beside it. If it is in the same list, the list as it is
  saved now stands under yours, and the Save bar offers **Keep mine** and **Discard mine**. After Keep mine, Save says what it does.
- **Comments in the file** stay. In the rare form where a save would lose them, the page asks "Save without the comments?" first. Cancel saves
  nothing and keeps what you typed. Add project, Remove project and a project's folders ask, too.
  Move changes no settings, so it asks nothing.
- **Each status and priority** says how many tasks have it; for a status the number is a link to them. Removing one that is used asks where its
  tasks go: to another one, a new one of the same draft, too, or, for a priority, to no priority. One status of the kind To do and one of the
  kind Done always stay. If a removed one gets tasks before you save, it is back in the list and asks, too: the
  numbers are read again just before such a save. After Save a message says how many
  tasks moved, and where to.
- A status or priority that tasks have and the list doesn't gets its own line with **Move**: a save could not move them, or a file was
  written by hand. Nothing else moves these tasks, neither the Move of another line nor Save.
- **When the task files can't be read,** no number is shown, and none is taken for 0. When `settings.yaml` or the file of a project
  can't be read, the page says so and nothing can be saved: the Save bar says why and offers only **Discard**, and what is typed stays.
- **Default project** is where Create puts a task when no project filter is set.
- **Trash:** deleted tasks and notes, the last one first, 20 at a time, with the time they were deleted. Restore is done at once and is no part of the
  Save bar. A Restore that fails says why beside the record.
- The old anchors `#ts-statuses`, `#ts-priorities` and `#ts-default` lead to the same parts; `#ts-projects` leads to Projects.

**Projects** are not edited here. The name, the description, the color and the content folder of a project are in its Settings
tab. A project without a `project.yaml` has its folders there too: each change of them is saved at once. The link "About" of such a
project has no field: one that the file holds stays there and works.
