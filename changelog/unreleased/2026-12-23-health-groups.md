---
type: Added
summary: "Health checks in groups with who fixes each, served as GET /api/health/content, and broken links between Markdown files."
---

## What changed
`GET /api/health/content` lists every health check as Needs you, Agents can fix, For information or Passing, with its
items and their addresses. Two checks are new: reports unread for more than 7 days, and broken relative links between
Markdown files in `content/`. Doctor warns with the same number of broken links. No page uses the list yet. A check says
passing only when everything it depends on was read.

Markdown link reading also knows brackets in pairs, `<…>` with spaces (in references too) and titles in `'…'` or
`(…)`. Moving a mission or a project now rewrites such links whole, and the knowledge index finds them for files that
change from now on. A move now leaves a target that does not change as it was written, keeps encoded names
encoded and leaves doubtful text alone (a tag or a citation in angle marks, an address after an empty line).
