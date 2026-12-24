---
type: Changed
summary: "A document in the Library opens with everything that belongs to it, and has a page of its own."
---

## What changed
- An open document shows its title, type and place first, then its text. Its fields are in the fold Details.
- A line above the text says when a newer document replaced it, and leads there.
- Links to other documents open in the same place, and Back returns to the one before. A link or a picture that leads nowhere says so.
- Pictures that lie beside a document are shown.
- Under the text stand a mission's sessions, the sessions before and after this one, its other files, its sources, and what links it.
- "Open full page" gives a document the whole window, with an address you can keep: `/library/item/<its place>`.
- "Mark read" (or `m`) says why when it could not be saved.
- The Library only shows a mission or a captured note. A mission's status is changed in the mission, and a note is changed, processed and deleted in the Inbox, one press away.
- The old editor of a note is gone. The Inbox changes the title and the text of a note; its other fields and its file name are changed in the file. "Link from…" went with it (`POST /api/items/link`): write `[[name]]` in the text of the other document.
- A document whose title is a number or a day no longer breaks the page.

## Upgrade steps
None.
