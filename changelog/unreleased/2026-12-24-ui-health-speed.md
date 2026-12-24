---
type: Changed
summary: "Health opens in about a second instead of several, and says in words what it couldn't read."
---

## What changed
- **Health** (`/library/health`) uses what it has read of a note for all of its checks, instead of opening the note up to four times, and after a change it reads again only what changed. After a start the dashboard also reads the notes ahead for it, in small portions while no page is waited for. The checks and what they find are the same.
- **What can't be read has a name that means something:** "1 session log", "Approved skills" and "Reports" in Health, a document's title in the Library, "Waiting" and "Documents" on Projects. The path and the exact reason are in the details of the alert.
