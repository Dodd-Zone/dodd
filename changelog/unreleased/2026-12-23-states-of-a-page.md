---
type: Added
summary: "For people who work on Dodd: one command opens a new dashboard page in each of its states, takes pictures and collects its texts — with made-up data and a clock that stands still"
---

## What changed

`node apps/control-plane/e2e/lab.mjs` (docs/dashboard/tests.md, "Every state of a page"):

- `list` names the states of each new page, and what a state that isn't there yet waits for.
- `pictures` takes a page's states in six sizes. The same state is the same picture every time.
- `texts` writes every heading, label, button, tooltip, message, tab title and name for screen readers into one file, with its
  place. It marks words that the new pages took away and texts that differ only in case or ending.

Projects, Tasks, Missions, Roadmaps, Inbox, Library, Lessons, Feed, Jobs, Providers, Versions and updates and Review have
their states. Nothing changes in an installed Dodd.
