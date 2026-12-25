---
type: Fixed
summary: "Changing a task, or renaming, archiving or restoring a note, keeps the labels, numbers and comments you typed into its header."
---

## What changed
- A changed status, or a renamed or archived note, wrote the whole header again: `labels: urgent` without a list was deleted, `1.10` became `1.1`, a phone number `0105551234` became `105551234`, and comments were gone. Now only the changed lines are written. A new property goes to the end of the header. The header is still written again as a whole, without its comments, when it stands between `{ }` or starts with `---json`, when the changed value has an anchor (`&name`), or when it ends with a `|+` block.
- One value without a list counts as a list of one, and `- Plan: see page 4` in a list as its words. The model advisor reads a single label, too.
- A report whose header is words, a list or `{ ... }` can still be read after it was marked as read.
- A mission whose header is a list or words takes a new status. With a list the page said it was changed and nothing was saved; with words it gave an error.
- A link to a heading of a note (`plan.md#costs`) follows the note's new name.
