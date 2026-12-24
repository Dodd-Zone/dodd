---
type: Changed
summary: "The dashboard's documentation has one file for each page, in docs/dashboard/, and says what the new pages do."
---

## What changed

- `docs/dashboard.md` keeps what holds for every page (layout, look, tab titles, keyboard, HTTP API) and lists the files of the pages.
- An old Library link to a view that no filter can show (`/library?view=today` or `?view=stale`) says "The Library has no such view any more".
  `GET /api/items?view=` still answers both.
