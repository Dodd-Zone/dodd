---
type: Added
summary: "Health checks in groups with who fixes each, served as GET /api/health/content."
---

## What changed
`GET /api/health/content` lists every health check as Needs you, Agents can fix, For information or Passing, with its
items and their addresses. Two checks are new: reports unread for more than 7 days, and broken relative links between
Markdown files in `content/`. No page uses the list yet. A check says passing only when everything it depends on was
read.
