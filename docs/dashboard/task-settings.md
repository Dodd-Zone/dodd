# Task settings `/tasks/settings`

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

<!-- WAVE: to be merged into the text above -->

# Task settings

This text replaces the section "Task settings `/tasks/settings`" of [dashboard.md](../dashboard.md) and is put there before the
release.

The Settings button of Tasks. The page edits the statuses, the priorities and the default project of `content/tasks/settings.yaml`
([tasks-and-mcp.md](../tasks-and-mcp.md)), and under them is the trash.

- **One Save** for the three. What is typed stays while the page is read again, while a save is slow or fails, and after a Restore. It is
  kept in this browser until you save or discard it: another page, closing the tab or a reload asks nothing and loses nothing.
- **A change from elsewhere:** if it is in another part, your save goes in beside it. If it is in the same list, the Save bar asks which
  one counts.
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
  can't be read, the page says so and nothing can be saved.
- **Default project** is where Create puts a task when no project filter is set.
- **Trash:** deleted tasks and notes, the last one first, with the time they were deleted. Restore is done at once and is no part of the
  Save bar. A Restore that fails says why beside the record.
- The old anchors `#ts-statuses`, `#ts-priorities` and `#ts-default` lead to the same parts; `#ts-projects` leads to Projects.

**Projects** are not edited here any more. The name, the description, the color and the content folder of a project are in its Settings
tab. A project without a `project.yaml` has its folders there too: each change of them is saved at once. The link "About" of such a
project has no field any more. A stored one stays in the file and works.
