---
type: Fixed
summary: "Notes: the header at the top of a note has a limit for its size, 100,000 characters when written out."
---

## What changed
- The header has a limit for its size when written out. Real notes stay far below it. The text under the header has no
  such limit.
- A note above the limit is treated like one whose header can't be parsed: it stays in the list, and the file is not
  changed. The Library, its page, Health and the lessons page name it with the reason. The same goes for tasks, inbox
  notes and lessons.
- The dashboard, tasks, inbox notes, lessons and the hooks share the limit, `readData()` in
  `packages/core-lib/src/frontmatter.mjs`. A session goes on without such a lesson. Roadmaps, the search index of the
  content and the project context read headers themselves and are unchanged.
- Changing a task or an inbox note, filing or processing a note, marking a report as read, changing a status, and
  accepting, verifying, merging or moving a lesson or memory neither change a file above the limit nor write a header
  above it: they say why, and the file stays as it was. Links rewritten after a rename, content moved with the script
  and the report of a Codex job are not measured.
- `session_log_write` refuses a log whose header is above the limit, and does not replace one that is there with such a
  header. It says so, in a dry run too.
- One inbox note that can't be read no longer hides the others in the trash and among the processed notes: it is named.
- The kept index of the lessons (`.dodd/lessons/index.json`) is built anew once.
