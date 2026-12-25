---
type: Fixed
summary: "Tags that can't be listed are no longer read as \"Up to date\", and clearing the Codex notice keeps the record of the update."
---

## What changed
- The update plan blocks, or warns where something else moves, when a pack's release tags can't be listed. A repository whose refs can't be listed is no longer read as one without tags.
- "Clear message" under the notice about Codex's settings removes only that notice, so an older failed command-line upgrade stays over.
- A status file whose Codex rows are not a list is named as unreadable.
- The hint for a mismatched release folder names a kept folder by the words `gc --ws` uses.
