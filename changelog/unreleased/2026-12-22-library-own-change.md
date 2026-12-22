---
type: Fixed
summary: "The Library shows its own changes without a reload — a mission's new status, “Mark read” and the page's refresh update the open document, and the feed counts days on the workspace's clock."
---

## What changed

- A saved status change, "Mark read" (button and `m`) and the page's own refresh (`r`, "Refresh this page" on a phone) read the open document again where it is: no loading state, the scroll position and the text typed in the note editor stay. A status change before this one stayed on the screen until a reload.
- The results of a typed search are found again as well, so the row and the "Mark read" button there are right too.
- A reading that fails after such a change leaves the document on the screen. The first reading of a document still says that it failed.
- The feed's day headings took a file without a date by its UTC day, so for some hours after midnight a new file stood under "Yesterday" in a zone ahead of UTC. They now use the workspace's time zone.
