---
type: Changed
summary: "`release.mjs --finish` no longer waits for a third test run of the same content — when the release commit passed on `stage` and in the release pull request, it tags the merge while the run on `main` is still going, and prints where to look at that run. A run on `main` that has failed still stops it."
---
