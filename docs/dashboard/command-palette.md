# Command palette

Ctrl K (Cmd K on a Mac), Search in the top bar, or Search under More on a phone. One box finds anything by its name, opens a page or runs a command.

- **Without a word** it lists the pages, under **Go to**.
- **With words** the results are grouped by kind: pages and commands first, then the records (tasks, projects, missions, roadmaps, Review, Library, lessons, jobs and sessions), the kind with the best hit first. A project, a mission or a roadmap whose whole name you typed comes before all of them. A group that has more than it shows says how many, as "Tasks · 8 of 12".
- **`#`** searches tasks only, by title, key or id.
- **`>`** lists the commands: Capture, Create task, Feedback, Keyboard shortcuts, and turning the single-key shortcuts off or on. **Keyboard shortcuts** is the list of all keys with the switch of the single-key ones; `?` opens it too.
- **Keys:** the arrows move, Enter opens, Esc closes; on a phone, Back closes it too and stays on the page. Enter on a page, a command or a row you chose opens it at once; pressed before the results are there, it opens the first of them.

What is found comes from the name index (`GET /api/names`). Where a part of the workspace can't be read, the palette says which one and searches the rest. Opening a result is a new step of the browser's history; the words typed are not part of the address.
