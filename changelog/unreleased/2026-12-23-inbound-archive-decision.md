---
type: Fixed
summary: "An Inbound archive file that can't be read is no longer written over."
---

## What changed
- Archiving a row that asked for a decision now also records its label, title and source. The decision is kept after the source stops sending the row.
- Undo brings back the entry as it was.
- Entries written before stay valid. An older Dodd ignores the new field.
