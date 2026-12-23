---
type: Added
summary: "For people who build Dodd: every text of a dashboard page in one file, for reading and correcting — with five more pages in all their states"
---

## What changed

`node apps/control-plane/e2e/lab.mjs texts <rows>` writes every heading, label, button, tooltip, message, tab title and name for
screen readers that the states of a page show into one file, with its place. It marks words that the redesign took away and
texts that differ only in case or ending. Roadmaps, Inbox, Library, Jobs and Providers have their states now.
Nothing changes in an installed Dodd.
