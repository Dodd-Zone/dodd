---
type: Fixed
summary: "The guard follows more ways to clear the state folder, and answers in time when a short command changes the folder often"
---

## What changed
- The guard of the state folder also reads files that `find` or `Get-ChildItem` hands to a loop, to `parallel` or to a small shell text, and
  it tells a test that names files from one that only asks for an age.
- It reads escaped quotes, more redirects, and a `cd` below a folder that isn't known.
- A command with five or more folder changes, or with very many names to look up, is checked against the clock, as a very long one is.
- Cleaning up files that are named, or in another folder, passes as before.
