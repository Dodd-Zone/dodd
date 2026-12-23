---
type: Added
summary: "For people who build Dodd: one command opens a dashboard page in any of its states, takes its picture and collects its texts — with made-up data and a clock that stands still"
---

## What changed

`node apps/control-plane/e2e/lab.mjs` (docs/dashboard.md, "Every state of a page"):

- `list` names the states of every page of the redesign, and what a state that isn't there yet waits for.
- `pictures` takes a page's states in six sizes. The same state is the same picture every time.
- `texts` writes every heading, label, button, tooltip, message, tab title and name for screen readers into one file, with its
  place. It marks words that the redesign took away and texts that differ only in case or ending.

Projects, Tasks, Roadmaps, Inbox, Library, Lessons, Feed, Jobs and Providers have their states. Nothing changes in an installed Dodd.
