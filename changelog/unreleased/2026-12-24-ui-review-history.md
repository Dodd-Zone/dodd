---
type: Changed
summary: "The History tab of Review lists everything that was decided, and opens each decision beside the list."
---

## What changed

- History holds every kind: answered and withdrawn questions, lessons and lesson candidates, knowledge updates, approvals, ideas, archived Inbound requests and the feedback reports you kept. Before it held the latest 20 updates and approvals.
- Search, kind, outcome and project narrow it, and stand in the address.
- A row opens the decision: what was asked, the answer or the reason, what it led to, and the files before and after where they are still kept.
- A decided question, lesson candidate, idea or feedback report names who asked or reported it. A knowledge update and an activation have the fold "Revision details". An idea that was sent as an issue is marked "Posts publicly".
- "Propose restore" at an applied knowledge update makes an update that puts its files back. It waits in Review like any other.
- An item that was decided elsewhere has a link to its decision.
- After a decision the next item no longer opens by itself when you have already gone on to another place on the page.
- With the keyboard, opening a file from the Summary takes you to "Compare files".
- Links to a knowledge update, an activation or an Inbound item that Dodd sent before this version still lead to it.
- For people who build on Dodd: `GET /api/review/history` gives the same list, newest first, with search, filters and pages. It only reads, and names a store that can't be read.
