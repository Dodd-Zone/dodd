---
type: Security
summary: "Bound regex cost on untrusted content — Markdown link extraction, task comment writes and the improvement-bullet backfill no longer slow down on pathological text."
---

## What changed
- Markdown link extraction in the content index and in content moves (`content-links.mjs`) scans each target once, so the cost is linear in the file size. The matches are the same as before.
- Adding a task comment trims the end of the existing comment file with `trimEnd()` instead of a backtracking pattern. The stored text and the separator between comments are unchanged.
- The `proposals --backfill` reader of "Dodd Improvements" bullets no longer backtracks on a very long line of blanks. A bullet marker must now be followed by a space or tab (it used to accept any whitespace character).
- New self-tests compare the new code with the former behaviour and time a 64 KiB hostile input for each.
