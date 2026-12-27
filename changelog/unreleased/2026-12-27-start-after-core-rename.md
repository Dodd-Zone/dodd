---
type: Fixed
summary: "A clone on a port of its own starts again after its folder was renamed or moved, and never runs another core that stands under the old name."
---

## What changed
- The links in `apps/control-plane/.next-launch-<port>` that lead to the clone's old place are made anew at the start. Only the links are removed, never what they lead to.
- A real folder, a file or a link of your own in the place of such a link is kept: the start stops and names it.
