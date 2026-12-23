---
type: Added
summary: "One read and one save for a project's settings, for both kinds of project, with a logo upload."
---

## What changed
`GET` and `PUT /api/projects/<KEY>/settings`, for the redesigned Settings tab of a project (no page uses it yet).
One form for a project with a `project.yaml` and for one that is only in the task settings: name, description,
status, color, aliases, default tab, logo, folder and the repositories with their folders on this PC. A save is one
result: the logo is checked first, and a failed second write leaves nothing behind. A value the project's kind can't
store, a removed alias and a name another project has are refused by name. Comments stay in both files. Only the
dashboard page's own request may write. The two older routes are unchanged.
