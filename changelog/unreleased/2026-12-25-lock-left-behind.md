---
type: Fixed
summary: "Ideas and lesson candidates: a full disk no longer leaves a lock behind that stops every later decision."
---

## What changed
- When the lock of a list (`queue.json.lock` in `.dodd/proposals` or `.dodd/lessons`) could be made but not written, the
  empty file stayed, and nothing in that list could be decided until somebody deleted it by hand. It is taken away again
  now, and the next try works as soon as there is room. A lock of another writer is never touched.
