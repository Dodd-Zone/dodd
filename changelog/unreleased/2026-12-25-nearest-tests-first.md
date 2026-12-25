---
type: Changed
summary: "A pull request runs the tests nearest to its change first — the merge queue still runs every test."
---

## What changed
- Of the tests that a change can reach, a pull request runs the nearest: those that use the changed file directly or through the fewest other files, and those with a like name. For each changed file that is about four minutes of browser specs, which run side by side, and half a minute of self-tests. The log of the `changes` job names them and counts the rest.
- A changed test always runs. A change that can touch everything still runs everything, and so does a pull request into `main` for all tests it can reach.
- Type files beside plain JavaScript no longer make every test run: the type check covers them.
