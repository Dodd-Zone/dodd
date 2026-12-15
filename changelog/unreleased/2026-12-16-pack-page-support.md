---
type: Fixed
summary: "Pack pages: filter chips filter, the identity column stays beside the inspector, and the phone header fits."
---

## What changed
- A pack page reads `?tab=&filter=` and applies the filter its chips link to, with the chip marked as current (before, every chip showed all rows).
- An Inbound address for a source that a pack page lists, such as `/inbound?tab=worktrees`, opens that pack page with its filter. An unknown tab still opens the default tab, and now says the requested source is not installed.
- Beside an open inspector (wider than 1240px), a provider table hides its `mono`, `dim` and `optional` columns and shows Details as an icon. This now applies on pack pages and System > Jobs as well as on Inbound. The `fill` column is never hidden, even when it is `mono`.
- A source result may carry `detail`, the provider's raw message behind its plain `error` (at most 4,000 characters kept). Inbound's error block, System and pack pages show it as text in a collapsed Details fold.
- An Inbound source tab whose source failed reads "could not read" (no rows) or "N+" (a partial read) instead of a count of 0.
- A table cell may carry a `title` (its tooltip, up to 500 characters). For example, a shortened path can keep the whole path on hover.
- On a phone, the pack page's description moves from the top bar into the page, where it wraps in full. The empty band above the first source is gone, and filter chips that run past the edge show a shade at the right edge.
