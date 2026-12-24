---
type: Added
summary: "For people who work on Dodd: named browser tests, with the pictures they take, run on GitHub with one command."
---

## What changed

- The workflow `browser-specs.yml` runs only the browser specs you name, on any branch that has this file, and keeps their pictures for 7 days
  (`docs/dashboard/tests.md`, "End-to-end suite").
- `apps/control-plane/e2e/run.mjs --only` takes several names with commas between them. A name that matches no file stops the run.
