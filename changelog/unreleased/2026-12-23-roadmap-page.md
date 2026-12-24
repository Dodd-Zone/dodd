---
type: Changed
summary: "A roadmap has a new page: a card for each stream, one row for each step, a search and a filter for Open, Done or All."
---

## What changed
- `/roadmaps/<slug>` is new. Each stream shows its count, progress and mission, and a step is one row with its task,
  pull requests and how late it is.
- A step's task opens beside the steps, and the page stays usable. In a narrower window it lies over the page, and on a phone it is the page.
- "Decide in Review" stands only at a step whose own task asked you something. An action that the roadmap names for you says "Waiting on you".
  The page no longer lists these actions or takes answers: both are in Review.
- The page says how many pull request states are known: "40 of 260 pull request states checked, 2 hours ago". It no longer says
  something else about a pull request than Inbound. The CI result is no longer shown.
- The note on a step that disagrees with its task reads "The plan says done, but task T-0006 is still to do", on the
  page and in what agents read.
- A damaged roadmap file is said in plain words, with the line, and first what to do.
