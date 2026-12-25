---
type: Fixed
summary: "Lessons are saved safely — the monthly review checks project pages, and applying a knowledge update reads the content fewer times."
---

## What changed
- The stores of the lessons (approvals, the queues, lesson and memory files, session checkpoints and facts) are now
  written the same way as the rest of Dodd: flushed to disk before they replace the old file, tried again when another
  program holds the file for a moment (Windows), and with no temp file left after a failure.
  A session's `facts.jsonl` takes a whole record or none, and a damaged approval state that is busy is moved aside on
  a later try. `@dodd/core-lib/fs-atomic` is now plain `.mjs`; its export name is the same.
- The monthly maintenance review reads project pages in `content/projects/<slug>/`, and lists a project folder
  without a `README.md`, or one that can't be read. The older `projects/work/` and `projects/personal/` groups are still read. The first report
  after the upgrade can show more findings.
- With `discover.frontmatter: true`, one read of a knowledge update walks through `content/` once, not once per step
  and file. Measured on 2,000 files: applying one file 1.2 s before and 0.4 s after, a set of 20 files 5.7 s before
  and 0.3 s after. The answers are the same.
- Applying a set of files reads each file again right before it is written. An edit made meanwhile stays, and the set
  is reported as interrupted, for Reconcile.
