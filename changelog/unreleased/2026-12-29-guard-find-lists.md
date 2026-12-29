---
type: Fixed
summary: "The guard also works out what a `find` hands to `xargs`, and what one takes that starts above the workspace"
---

## What changed

- A list of `find` that goes to `xargs rm` or `mv` is judged by all of its tests, as `-exec` and `-delete` are. One that leaves the state folder out by its name passes now.
- A `find` that starts above the workspace and asks for the state folder by its name is stopped.
