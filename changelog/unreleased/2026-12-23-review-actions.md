---
type: Added
summary: "In Review you can also decline a knowledge update or ask for changes."
---

## What changed
- **Decline** closes a knowledge update for good without applying it, with an optional reason. A set of files is declined as a whole.
- An interrupted update of one file no longer gets stuck when Apply can't finish it, because the file has changed or is gone. Decline closes it and says that part of it may be written.
- **Ask for changes** keeps your note with a lesson candidate, an idea or a knowledge update and decides nothing. The agent reads the note and answers it.
- After a crash in the middle of an Apply, the next Apply, Decline or Reconcile goes on by itself.
- A rejected lesson candidate now keeps your reason, too.
- A reason or a note has at most 800 characters. This also counts for `proposals.mjs reject --note`, which had no limit before.
- These choices take only a click on the dashboard's own page. An agent can't make them.
- An older Dodd shows a declined update as unavailable and never applies it.
- For people who build on Dodd: the routes are in `docs/dashboard.md`, "Review". There is also one that rejects several candidates and ideas at once. No page offers it yet.
