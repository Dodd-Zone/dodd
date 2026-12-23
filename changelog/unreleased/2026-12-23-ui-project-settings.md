---
type: Changed
summary: "A project's Settings tab is one form with one Save, also for a project without a project.yaml."
---

## What changed
The Settings tab of a project has its new look: one column with identity, lifecycle, branding, presentation, and the folder
and repositories with Copy path, and one Save bar that names what is unsaved. A project that is only in the task settings
has the same form and can be removed there; its tasks go where you say. The logo is picked with Browse. The status says what it does before you save it.
What can't be saved says why at its field, and a field that changed elsewhere meanwhile is never replaced unseen.
App access is part of the page: each thing the app asks for has its own Grant or Revoke, with one question, in plain words.
Typed text also stays when the project's file is gone for a moment, and what was saved doesn't go back for a moment when an older
reading of the page arrives after it.

Kind and fonts are no longer in the form; `project.yaml` keeps them.

Above the tabs of every project:
- An alert is there only when something of this project can't be read. A number that may miss something is "at least" that many ("9+") and says why below it.
  What belongs to no project, like a source of Inbound that isn't loaded yet, no longer makes a project's number uncertain.
- That a project has no `project.yaml`, or an older Worktrees profile in its place, is a hint on its Settings tab and no longer a warning on every tab. The hint says what a project file needs.
- A mission filed under a former key of its project is found with that project in the Missions list, as its tasks are.
- On the Overview, a mission with an agent says so once, with a link to the session, and no longer "Running" as well.
- "no change since yesterday" stays readable beside a number on a narrow window.
