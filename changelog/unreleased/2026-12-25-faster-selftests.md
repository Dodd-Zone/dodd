---
type: Changed
summary: "Four slow self-tests take about a quarter to half of the time they took"
---

## What changed
`names`, `project-page`, `feed-sources` and the view kit's self-test wait for what they need instead of fixed times, and
run cases that don't touch each other side by side, at most six at once. Cases and assertions are the same.
