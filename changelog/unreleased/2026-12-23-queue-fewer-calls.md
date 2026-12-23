---
type: Changed
summary: "For people who work on Dodd: the council queue job asks GitHub only once in a minute in which nothing changed — before, it made about 20 calls for each waiting pull request."
---

## What changed
- `council-queue-reporter` asks GitHub one question per run and judges a merge-queue group again only when something it depends on changed: its commits, its pull requests, their approvals or their CI. What it posts is still read fresh first.
- It keeps its answers in `.dodd/cache/council-queue-reporter/queue-memory.json`. The file can be deleted at any time, and `--dry-run` doesn't use it.
