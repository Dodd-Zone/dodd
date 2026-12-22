---
type: Added
summary: "The @dodd/ui package gains Compare files. Nothing in an install changes: no host uses the package yet."
---

## What changed
- `CompareFiles`: what changed in each file, line by line, unified or split, with a list of the files. Added, removed and renamed files, files that are out of date, cut off, the same or not readable say so in words. Files of 5000 lines stay usable, and characters that can't be seen show as their code.
- `diffLines`: the lines and counts of one comparison, for a host.
- Boxes that scroll up and down, not only sideways, can be reached with the Tab key.

## Upgrade steps
None.
