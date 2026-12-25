---
type: Changed
summary: "A pull request runs the tests nearest to its change — the merge queue still runs the whole suite."
---

## What changed
- On a pull request `ci-select.mjs` also works out which files stand behind each self-test, browser spec and smoke step: imports, workspace packages, the scripts and folders that a test names, the page behind each address a browser spec opens or clicks to, and the API routes of that page (`ops/scripts/lib/affected.mjs`, `ops/scripts/lib/ci-tests.mjs`). It hands the runners a list of tests to leave out (`CI_SKIP`).
- Of the tests that a change can reach, the nearest run: those that use the changed file directly or through the fewest other files, and those with a like name. For each changed file that is about four minutes of browser specs, which run side by side, and a minute of self-tests. The log of the `changes` job names them and counts the rest.
- A changed test and a new test always run, and so do the quick self-tests that read the source itself, such as the style rules.
- A doubt runs everything: a changed code file that no test is known to use, a new self-test that nobody starts, a file of the root, the workflows, the selection itself, or a list that cannot be made.
- The browser suite takes only as many of its six parts as the chosen specs are worth. A part without specs ends before the install.
- The merge queue, pushes and manual runs are unchanged: every test, on Node 24 and 26. A pull request into `main` runs every test it can reach.
