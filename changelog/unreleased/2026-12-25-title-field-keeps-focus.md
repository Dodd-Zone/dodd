---
type: Fixed
summary: "An open title field stays, with the focus, when its record can't be renamed for a moment — what is typed no longer goes to the page's keyboard shortcuts."
---

## What changed

A task's title field was taken away and drawn again without the focus when the panel read the task's file while it could not be read,
or while an agent had the task. The next `n` then opened Capture. The field now stays; a title typed while the record can't be
renamed is kept in the field and saved by Enter once it can. Under it stands: "The title can't be changed now. What you typed stays here."

The field also stays when Enter was pressed just before the panel saw that the file could not be read, or a save was on its way at that
moment. Opening another record or closing the panel while such a title is held asks before it is lost.
