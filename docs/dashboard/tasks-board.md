# Tasks: the board

A part of [dashboard.md](../dashboard.md), "Tasks `/tasks`". It replaces there:

- the paragraph "**Board** (`?view=board`)" with the text below;
- the section "**Task detail.**": the editor it describes is gone, and "**An open task**" describes the panel that every page opens now;
- the names of `DatePicker.tsx` and of a task's project and labels under "Controls": those pages use the components of `@dodd/ui`.

## The board

**Board** (`?view=board`, `components/tasks/board/`, sheet 06) draws the found tasks of the list as cards, a column for each status that the
task settings put on the board, also while it is empty. A closed status shows the last 14 days. What is not on the board (older ones, tasks
of other statuses) is counted under it with a link to the list; for the older ones that is the list of all finished tasks. A column that is
empty because of a filter says "None found". A file that can't be read is named above it. The board has no
lanes: `group` belongs to the list. In a column, the task that is due first stands first, or what `sort` says.

A task of yours goes to another status by its handle, with a mouse also by the card itself, or with the keys: Space lifts it, ← and →
choose a column, Space drops it, Escape leaves it. An agent's task has a lock: only agents change theirs. A card stands where it was
dropped at once; its place in the column is the sorted one, and it is scrolled into view. A second move of the same card waits for the
first. With a task open beside the board, j and k go to the card after and before it. When a move is refused or the task was changed elsewhere, the card goes back to where the task is, and it and a message say so.

The cards scroll in their columns, so the page keeps its height with hundreds of them. Where the columns don't fit, the board scrolls
sideways, and an edge fade says at which side there is more. Back returns from the board to the list. A card shows the key, the title, the
owner, when it is due, its priority and what it waits for; its checklist and labels are in its panel.

## The list by due date

**More** in the toolbar of the list also groups by due date (`?group=due`): Overdue, This week, Later and No date, whatever the project.
