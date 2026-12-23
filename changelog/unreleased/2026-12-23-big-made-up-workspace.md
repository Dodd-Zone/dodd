---
type: Added
summary: "For people who work on Dodd: a made-up workspace as big and uneven as a real one — 133 open tasks, 200 sessions, 34 active missions"
---

## What changed

The generator of the browser tests has a mode `lab` (`apps/control-plane/e2e/fixtures/e2e-workspace.ts lab <dir>`), and six
scenarios that each make one thing go wrong in it: a failing job, a drifting roadmap step, a stale proposal, a waiting release, an
overdue task, a broken pack. Nothing changes in an installed Dodd.
