---
type: Changed
summary: "The dashboard asks before a save of the task settings would lose the comments in settings.yaml."
---

## What changed

A save changes `content/tasks/settings.yaml` in place and keeps your comments. A few forms can't be changed in place (the whole file between
braces, an anchor whose value goes while an alias still refers to it); the file is then written new, without the comments. If it has some,
Task settings, "Add project", "Remove project", a project's folders and "Move" now ask first. Cancel saves nothing and keeps what you typed.

For scripts: `PUT /api/tasks/settings` and `POST /api/tasks/projects` answer 422 with `code: "comments"` in that case. The same request with
`dropComments: true` saves as before.
