---
type: Fixed
summary: "Each dashboard page has its own browser tab title and an icon, and Inbox and Review titles show keyboard focus."
---

## What changed
- Every page sets its tab title ("Tasks · Dodd", "Review · Activation · Dodd"), including the page's view or open record, and a missing page, pack page or roadmap has its own. The titles are defined in `lib/page-titles.ts`.
- The dashboard serves an icon (`/icon.svg`), and `/favicon.ico` redirects to it, so the first page load no longer logs a 404.
- The title links of Inbox notes and Review rows show the standard emerald focus ring.
