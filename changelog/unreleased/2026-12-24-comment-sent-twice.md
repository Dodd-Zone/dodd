---
type: Fixed
summary: "A comment on a task that was saved no longer comes back as \"Not saved\" when its answer was lost"
---

## What changed
- When the connection broke just after a comment was saved, the page could still say "Not saved" and put the text back into the field, although the comment stood in the list. Sending it again made a second one. The page now decides only from the comments that it has read after the break.
- A comment that was not saved says so also when the task was closed and opened again, and an older comment with the same words no longer counts as this one.
