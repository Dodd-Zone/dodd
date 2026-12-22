---
type: Security
summary: "More text is read in linear time — Tasks, mission titles, email masks, frontmatter and memory links no longer slow down on crafted text."
---

## What changed
Several places that read text from files, tasks, session logs and configuration used patterns whose cost grew faster than the text. They now read each stretch of text once, so the cost is linear in its length. The results are the same as before:

- **Task bodies:** adding to a task or recording a decision answer trims the end of the body with `trimEnd()`.
- **Mission titles in the brief**, **the worktree line in a `.git` file**, **session lists in task frontmatter** (a trailing comment is cut), and **Markdown frontmatter edits** (the lines of the header).
- **Email masks** in outcome text and in session checkpoints.
- **Flow-style keys** in the model catalog file.
- **Wiki links** in the memory folder, read by the maintenance review, now use the same scanner as the content index.

New self-tests keep each former pattern as a reference, compare results on random and edge text (words are never joined, blanks between words stay), and check that cost scales linearly while the same check fails on the former pattern.
