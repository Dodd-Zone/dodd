---
type: Fixed
summary: "A lock is given back also when the folder for old locks can't take it"
---

## What changed
A finished action leaves its lock in the folder `old` beside it. When that folder belonged to another user, was read-only, was a plain
file or could not be made on a full disk, the action ended in an error and the lock stayed held for as long as its program ran. Now the
lock is removed in that case. When the folder of the lock itself can't be written, the lock stays, as before.
