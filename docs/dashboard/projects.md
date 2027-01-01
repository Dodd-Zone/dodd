# Projects `/projects`

Every project with a `content/projects/<slug>/project.yaml`, and those that are only in the task settings: open, overdue and due tasks, what waits for you, the last change.

| State | When |
| --- | --- |
| Needs attention | Something waits for you, or a task is overdue |
| On track | A task is due today, or something changed today or yesterday |
| Paused, Archived | You set it so (`status` in `project.yaml`). It then never needs attention, whatever waits or is overdue |
| Quiet | Everything else |
| Unknown | Something that can't be read could change the answer; it is named above the list |

- **The folder in Add project** can be typed or pasted as a full path, also one that begins with `~/`. The list under the field shows only folders near the workspace. If the folder is not there, the form asks before it adds the project.
- **Sort: Attention** counts 3 for each waiting item, 2 for an overdue task, 1 for one due today.
- **"3+"** means at least 3, because something could be read only in part. "–" is not 0.
- The Overview, this list and the project's page take state and numbers from one place, `listedProject` in `lib/pages/projects.ts`.
- **Add project** asks for name, key, description and folder, and writes them into `content/tasks/settings.yaml` (`POST /api/tasks/projects`). A key or name that is taken is refused, and so is the folder of another project. An agent adds one with `project_add`. More folders: the Settings tab of [its page](project.md).
