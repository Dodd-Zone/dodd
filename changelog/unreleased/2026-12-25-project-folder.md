---
type: Added
summary: "A project's Settings tab sets where its repositories are on this computer, so a session in such a folder belongs to the project"
---

## What changed

- A project with a `project.yaml` has a path field for each of its repositories under **Folder and repositories** (one for the whole project when it names none). The folder is saved to the private `.dodd/machine.yaml`; the other lines of that file stay as they are.
- A folder that another project has, or that lies inside or around one, is refused, so a saved folder never makes a session stop finding its project. A path that was not saved stays in its field.
- Only the dashboard's own page can set it. A request from anywhere else is refused and writes nothing.
