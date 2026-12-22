---
type: Fixed
summary: "Refresh on a roadmap page says how many pull requests are left — and a feed name can no longer reach a file outside the feed cache."
---

## What changed
**Refresh** on a roadmap page asks for 25 pull requests a press and now says how many are left. One
that always fails goes to the back of the line, a second press while it runs starts nothing new, and
two roadmaps refreshed at once keep both results. The newer result of the Inbound GitHub cache is
now really used, in the form the GitHub pack writes it, and a damaged cache file is ignored.

A feed name in a project's `project.yaml` that is not a plain name could delete a `.json` file
outside the feed cache when the page was opened or refreshed. Such a name now reaches no file.
