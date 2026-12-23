---
type: Changed
summary: "Markdown links with brackets, spaces or every title form are read whole, moving content rewrites them safely, and doctor names broken links."
---

## What changed
Moving a mission or a project now rewrites links with brackets in pairs, `<…>` with spaces (in references too) and
titles in `'…'` or `(…)` whole. A move leaves a target that does not change as it was written, keeps encoded names
encoded and leaves doubtful text alone (a tag or a citation in angle marks, an address after an empty line). The
knowledge index finds such links in files that change from now on. Doctor warns when a Markdown file in `content/`
links to a missing file or heading.
