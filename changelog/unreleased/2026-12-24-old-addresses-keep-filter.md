---
type: Changed
summary: "Saved addresses of 0.65.0 lead to what replaced them — Project context, and two filters of the jobs."
---

## What changed
- `/library/project-context?project=` opens the Context tab of that project. The project can be its key, its name or a former key, as before. One that isn't found is named on the page.
- System > Jobs has no filter for the category any more: `/system?jcat=<category>` searches the jobs for that word.
- It has none for jobs that run elsewhere either: `/system?jstate=elsewhere` shows no job and says that Status has no such value.
- An address of System > Jobs with the `filter` of a pack's list opens Jobs without it, when that list is now on the pack's own page.
- The `stale` rules of `content.yaml` are used only by `GET /api/items?view=stale`, no longer by a page.
