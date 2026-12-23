---
type: Changed
summary: "A new page for one roadmap — a card and a fold per stream, one row per step, search and an Open, Done or All filter."
---

## What changed
- `/roadmaps/<slug>` is rebuilt. Each stream shows its count, progress and mission, and a step is one row with its task,
  pull requests, how late it is, or "Decide in Review". A step's task opens over the page, in the panel of the Tasks page. Closing a side panel gives the focus back to the row that was pressed, also where two rows show one record.
- The page no longer lists owner actions or takes answers: both are in Review.
- Pull request states have one reader for both caches, so the roadmap page and Inbound no longer say two things about one
  pull request. The CI result is no longer shown on the roadmap page.
- The note on a step that disagrees with its task reads "The plan says done, but task T-0006 is still to do", on the
  page and in what agents read.
