---
type: Fixed
summary: "The council reporter checks the real stage branch — Its landed check compares against the SHA of refs/heads/stage, not the bare name stage, and records why a check failed."
---

## What changed
- `council-queue-reporter.mjs`: before it skips a failure as `landed`, the reporter resolves `git/ref/heads/stage` to the branch tip's SHA and compares `<tip sha>...<group commit>`, so a tag named `stage` cannot stand in for the branch. A ref that cannot be read, or that is not that branch pointing at a commit, counts as not landed: the failure is posted.
- When the landed check fails, the run record's row (`last-run.json`) keeps the posted description and adds the error in one short line, with token-shaped text masked.
- The `council-gate` and `council-status` selftests remove their temp folder on any exit, a throw included.
