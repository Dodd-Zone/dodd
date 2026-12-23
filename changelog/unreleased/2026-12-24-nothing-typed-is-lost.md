---
type: Fixed
summary: "What you typed is not lost or sent twice — a captured note, a task comment, an edited idea and its GitHub issue."
---

## What changed
- A proposal's GitHub issue is posted once. The attempt is written to the idea before `gh` runs. When its
  result is not known, the next press asks you to look on GitHub and posts again only after you confirm
  (`proposals.mjs issue <cid> --again`). An issue that was opened and could not be recorded is named by its address.
- Quick capture keeps a note until it is saved, also over a reload. A note whose answer was lost is looked
  for in the Inbox instead of being offered for saving again.
- A task comment whose answer was lost stays "not known" until the task has been read again.
- An edited title or summary on the Proposals page asks before you leave or reload.
