---
type: Added
summary: "An agent can add a project: tell it \"Add my project at <folder>\", and Dodd then knows the project by that folder."
---

## What changed
- New tool `project_add` (key, name, folder, description). It adds to the same list as **Add project** on the dashboard, with
  the same checks. It also refuses a folder that isn't there, and one that lies inside or around another project's or is a worktree of its repository,
  and a folder that holds your home folder or the workspace. No tool
  changes or removes a project.
- **Add project** on the dashboard now refuses the folder of another project, too: a session there would have found neither.
- Two programs that add a project at the same moment no longer lose one of them.
