---
type: Fixed
summary: "Saved addresses of 0.65.0 keep what they meant — a project's old Project context link and the category and Elsewhere filters of the jobs."
---

## What changed
- `/library/project-context?project=` opens the project's Context tab also for a key in lower case, a name or a former key, as 0.65.0 found it. A project that is not found is named on the page. The address is answered by a route of its own now, no longer by the redirect table.
- `/system?jcat=<category>` searches the jobs for the category, where the filter was dropped without a word.
- `/system?jstate=elsewhere` says that Status has no such value, where all jobs were shown.
- `docs/configuration.md`: the `stale` rules of `content.yaml` are used only by `GET /api/items?view=stale`, no longer by a page.
