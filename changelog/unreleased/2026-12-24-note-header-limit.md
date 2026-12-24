---
type: Fixed
summary: "Notes: the header at the top of a note has a limit for its size, 100,000 characters when written out."
---

## What changed
- The size counts as the header is written out in a page or an answer: a value that several fields share counts at each
  of them. The text under the header has no such limit.
- A note above the limit is treated like one whose header can't be parsed: it stays in the list, Health and its page
  name it with the reason, and the file is not changed. The same goes for tasks, inbox notes and lessons.
- One limit in one place, `readData()` in `packages/core-lib/src/frontmatter.mjs`, for the dashboard, the tools of
  agents and the hooks. A session goes on without such a lesson.
