---
type: Fixed
summary: "The guard works out what a `find` takes from a folder, and the key scan finds a GitHub or AWS key with an underscore right behind it"
---

## What changed

- The guard of the state folder asks every test of a `find` for that folder itself. A clean-up that leaves it out passes in more spellings, also with a path that ends in `/*`, and one that would take it with a depth or a group is stopped.
- The scan of keys and the masker's strict patterns no longer need a word to end behind a GitHub or AWS key.
- The search over your sessions builds its index once more after the update, with the stricter mask.
