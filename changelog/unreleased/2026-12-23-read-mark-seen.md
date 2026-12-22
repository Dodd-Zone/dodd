---
type: Fixed
summary: "“Mark read” shows at once in the Library — the list and the search no longer answer with the old state right after the click."
---

## What changed

"Mark read" and "Mark unread" were saved, but the list or the search asked for right after the click could still come from the server's memory, because only the file watcher told it about the change, a moment later. The row and the button then kept the old state until the next refresh. The save now says so itself, as the dashboard's other writes do. "Mark reports read" is fixed the same way.
