---
type: Changed
summary: "A pull request runs only the tests its files can reach — the merge queue still runs the whole suite."
---

## What changed
- On a pull request `ci-select.mjs` also makes a list of the tests that the changed files cannot reach: self-tests, browser specs and smoke steps. The runners leave those out (`CI_SKIP`). It follows imports, workspace packages, the scripts and folders that a test names, the page behind each address a browser spec opens and the API routes of that page (`ops/scripts/lib/affected.mjs`, `ops/scripts/lib/ci-tests.mjs`).
- A doubt runs everything: a changed code file that no test is known to use, a file of the root, the workflows, the selection itself, or a list that cannot be made. A new test always runs.
- The browser suite takes only as many of its six parts as the chosen specs are worth. A part without specs ends before the install.
- The merge queue, pushes and manual runs are unchanged: every test, on Node 24 and 26.
