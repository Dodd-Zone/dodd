---
type: Fixed
summary: "Inbound stays open when a source fails in an unexpected way — that source is named, and no record is lost for want of a key"
---

## What changed

- **A source whose code returns or throws a failure that is not text** took the whole Inbound page down, or looked like a source with nothing in it. It is named as failed now, and the other sources stay.
- **A cache file that no provider presents:** records without a key fell into one. Each stands in the list now; it can't be archived or made a task, because it has nothing to be recognised by. A key or a title that is a number counts as text.
