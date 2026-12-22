---
type: Fixed
summary: "Blank lines before a task's frontmatter no longer let a tool write over it — such a file now shows as a broken task file, and one broken task file no longer stops the lookup of a project by an old label."
---

## What changed
- A task file whose frontmatter or Git conflict mark comes after blank lines was read as a plain note, so a tool could write over it. Nothing reads frontmatter below the first line, so it now shows as a broken task file with the reason ("its frontmatter does not start on the first line" or "it starts with a Git conflict"). To repair it, delete the blank lines, and resolve the conflict if there is one. If the `---` is only a rule in a note, put text above it instead. A note that starts with a blank line and then ordinary text is still a task.
- Looking up a project by a label that only old tasks carry failed for every label when one task file could not be parsed. That file is now left out, and its task ID is returned as `unreadTasks` (also named in the error when nothing matches). Size and path limits on these reads still refuse the lookup.
