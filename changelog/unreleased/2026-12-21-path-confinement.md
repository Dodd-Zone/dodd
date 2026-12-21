---
type: Security
summary: "Confine inbox ids, lesson merge targets and path-picker requests to their own folders on every platform."
---

## What changed
- Moving an inbox item to another home accepts only a Markdown file directly in `content/inbox`. Separators of either platform, drive letters, colons, control characters and links are refused, and the code checkout is no longer a valid home.
- Merging a lesson candidate into a lesson requires a lesson id (`a-z`, `0-9`, `-`) that resolves directly under the lessons folder.
- The path picker refuses network (UNC) and device paths before the file system is asked anything, and checks that a path lies under a browse root as written before following links. A `DODD_FS_ROOTS` entry that is a network path is ignored.
