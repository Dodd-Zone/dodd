---
type: Security
summary: "Inbox, lesson and path-picker requests stay in their own folders — Inbox ids, lesson merge targets and path-picker requests are confined on every platform."
---

## What changed
- Moving an inbox item to another home accepts only a Markdown file directly in `content/inbox`. Separators of either platform, drive letters, colons, control characters and links are refused, and the code checkout is no longer a valid home.
- Merging a lesson candidate into a lesson requires a lesson id (`a-z`, `0-9`, `-`) that resolves directly under the lessons folder.
- The path picker refuses network (UNC) and device paths, and paths through a link to one, before the file system is asked anything. It checks that a path lies under a browse root as written before following links, so a path reached only through a link from outside the roots answers 403. Folder names are compared as written on disk, so a Unicode case variant of a root's name is a different folder. A `DODD_FS_ROOTS` entry that is a network path is ignored.
- A lesson folder or README that is a link out of the lessons folder can no longer be merged into.
