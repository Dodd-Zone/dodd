---
type: Added
summary: "One history of what was decided — `GET /api/review/history` lists the decisions of every Review kind together, newest first, for the next Review page."
---

## What changed
The new route reads what each store keeps of its past: answered and withdrawn questions,
decided lesson candidates and ideas, approvals of lessons, skills, checks and apps,
applied knowledge updates and archived Inbound requests. It gives one list with search,
filters by kind and project, and pages. It only reads. Where a store doesn't say who
decided, the row says nothing; a store that can't be read is named.

No page uses it yet; today's Review page stays as it is.
