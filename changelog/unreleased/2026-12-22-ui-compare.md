---
type: Added
summary: "The @dodd/ui package gains Compare files and Log. Nothing in an install changes: no host uses the package yet."
---

## What changed
- `CompareFiles`: what changed in each file, line by line, unified or split, with a list of the files. Added, removed and renamed files, files that are out of date, cut off, the same or not readable say so in words, and so does a change of line ends alone. Files of 5000 lines stay usable, and characters that can't be seen show as their code.
- `Log`: what a run wrote, with its status. "Copy whole log" is offered only when the host has the whole log; an end alone says that it is one. A reader further up keeps the place while the log grows. Logs that are being fetched, empty, gone or not readable say so.
- `CopyButton` can show words beside its icon, and `CodeBlock` shows "Copy", because a phone has no tooltip.
- `Document` reads addresses in `srcset` as a browser reads them.
- `Document` shows lists, yes or no and dates of a file's details in words, and tells a document that could not be read from an empty one.
- More characters that can't be seen show as their code, in paths too: fillers, tags and joiners that join nothing.
- The status word "Success" shows as done.
- `diffLines`: the lines and counts of one comparison, for a host.
- Boxes that scroll up and down, not only sideways, can be reached with the Tab key.

## Upgrade steps
None.
