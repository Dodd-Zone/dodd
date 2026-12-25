---
type: Fixed
summary: "A file that isn't saved as UTF-8 keeps its letters — Dodd no longer writes it back with é or ü replaced, and says how to save it instead."
---

## What changed
A note, task, report, mission, lesson or `dodd.config.yaml` saved in another encoding, such as Windows-1252 or UTF-16, lost every letter
outside plain English when Dodd changed it: archiving a note or marking a report as read was enough. Such a file is now left as it is, and
the page asks you to save it as UTF-8 first. A link to a renamed note in such a document stays, too, and the document is named. Files in
UTF-8 work as before. Letters that were lost earlier don't come back.
