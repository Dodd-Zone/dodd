---
type: Fixed
summary: "After an update that crashed, the way back no longer takes a new program for the update when that program has just got its process number."
---

## What changed

- `--recover` could refuse with "is still being run" (`txn-live`) although the update had ended: the system had given its process number to a new program while Dodd looked. Dodd now looks a second time before it says so.
- An update that really runs keeps its lock, also when Dodd can't read which program has the number.
