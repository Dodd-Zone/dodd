---
type: Added
summary: "A project's Settings tab sets where its repositories are on this computer, so a session in such a folder belongs to the project"
---

## What changed

- A project with a `project.yaml` has a path field for each of its repositories under **Folder and repositories** (one for the whole project when it names none). The folder is saved to the private `.dodd/machine.yaml`; the other lines of that file stay as they are.
- Only the dashboard's own page can set it. A request from anywhere else is refused and writes nothing.
