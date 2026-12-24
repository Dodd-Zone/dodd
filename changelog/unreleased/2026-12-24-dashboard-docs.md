---
type: Changed
summary: "The dashboard's documentation has one file for each page, in docs/dashboard/, and the command line names the button that Review has."
---

## What changed

- `docs/dashboard.md` keeps what holds for every page (layout, look, tab titles, keyboard, HTTP API) and lists the files of the pages.
- An old Library link to a view that no filter can show (`/library?view=today` or `?view=stale`) says "The Library has no such view any more".
  `GET /api/items?view=` still answers both.
- Activation, the approval of lessons and the updates of project knowledge are described as parts of Review, with their addresses.
- `doctor.mjs`, `lessons.mjs` and the line about paused or damaged lessons at the start of a session tell you to press "Approve current set". They named a button that is gone.
- The Dodd plugin is version 0.17.4.
