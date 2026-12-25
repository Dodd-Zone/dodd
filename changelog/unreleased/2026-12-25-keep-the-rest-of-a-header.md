---
type: Fixed
summary: "A click changes what you clicked and nothing else: labels, numbers and comments you typed into a file's header stay as they are."
---

## What changed
- A changed status, or a renamed or archived note, wrote the whole header again: `labels: urgent` without a list was deleted, `1.10` became `1.1`, a phone number `0105551234` became `105551234`, and comments were gone. Now only the changed lines are written. A new property goes to the end of the header.
- One value without a list counts as a list of one, and `- Plan: see page 4` in a list as its words.
- A report whose header is words, a list or `{ ... }` can still be read after it was marked as read.
- A link to a heading of a note (`plan.md#costs`) follows the note's new name.
- The trash shows when a note was deleted, not when it was last edited.
