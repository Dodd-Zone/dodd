---
type: Added
summary: "An archived Inbound decision stays in the Review history — the archive now records what the row asked, and one decided item can be read by its address."
---

## What changed
Archiving an Inbound row that asked for a decision now records its label, title and source,
read from the source, so the history keeps the decision after the source stops sending the
row. Entries written before stay valid and record nothing; an older Dodd ignores the field.
The history can also read one decided item with its summary and the files that were applied,
and says when they aren't kept any more. Undo brings back the entry as it was, and an archive
file that can't be read is no longer written over.
