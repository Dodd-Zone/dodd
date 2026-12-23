---
type: Fixed
summary: "For people who work on Dodd: the self-test of the Feed page no longer fails now and then."
---

## What changed

- `feed-page.selftest.ts` waits between two changes whose order it compares, so that both never have the same millisecond.
