# Tasks `/tasks`

Your work and your agents' as a **list** or a **board** (`?view=board`). An open task stands beside the list, on a phone in its place, and has a page of its own, `/tasks/<id>`. What a task is and the
tools for it: [tasks-and-mcp.md](../tasks-and-mcp.md).

- **Yours or an agent's.** You change your own tasks. An agent's is locked for you, on the board and in its panel (403); comments are open on every task. Giving a task to an agent asks first,
  because only agents can change it after that.
- **Create task** is on the page, in the palette and at `/tasks?create=1`. The owner is always you.
- **Overdue** is a task past its day that you could work on; one that waits keeps saying Waiting.
- **The board** has a column per status that [Task settings](task-settings.md) put there. A closed status shows the last 14 days. With the keyboard: Space lifts a card, ← and → choose the column, Space drops
  it, Escape leaves it.
- **Keys:** ↑ ↓ or j k go to the next task.
- **Changed elsewhere meanwhile:** another field is kept beside yours; for the same field the panel asks, with both texts in view.
- **Delete** moves to the trash, with Undo; the address of a task in the trash offers to restore it.
- **A file that can't be read** is a row of its own, above the others.
- **Checklist:** the task-list items in the notes.

## Work scopes

Each count on the dashboard, in the brief and in `task_list` (`scope`) goes by one rule in `packages/tasks/src/selectors.ts`, so a number and the list behind it agree.

| Scope | Tasks |
| --- | --- |
| `open` | Not closed |
| `overdue`, `overdue-workable` | Open and due before today; the second without waiting and blocked ones |
| `due-today`, `due-week` | Open and due today; due up to 7 days ahead, without waiting and blocked ones |
| `in-progress`, `waiting`, `blocked` | By category |
| `planned` | Open, planned for today or earlier |
| `ready`, `overdue-ready` | An agent's, open, with a `## Brief`; the same and overdue |

## The address

| Parameter | Values (the first is what you get without it) |
| --- | --- |
| `view` | `list`, `board` |
| `sort` | `due`, `priority`, `updated`, `created`, `title` |
| `group` | `due` (`project` in another order), `status`, `priority`, `owner`, `none` |
| `status` | `open`, `closed`, `all`, or status ids |
| `project` | Keys, separated by commas; `none` |
| `owner` | `me`, `agent` |
| `q`, `task` | Words; the open task |
| `due`, `closed`, `label`, `only` | `overdue`, `today`, `week`, `none`; `7d`, `14d`, `30d`; one label; `ready`, `planned`. Only a link sets these; each shows as a chip that you can take away |

Older addresses lead to these (`lib/old-addresses.ts`).
