---
type: Fixed
summary: "On Windows, a pack keeps its release's line endings, so `dodd packs lock` can pin it"
---

## What changed

- With the default setting of Git for Windows, `versions.mjs adopt` and `dodd update` wrote the files of a pack with Windows line endings. The pack then no longer counted as its release: `dodd packs lock` asked for `--adopt`, and an update did not list its new pin.
- A release folder now has the release's own bytes. One that was made earlier stays as it is until the next update of that pack. If you had confirmed its hash with `--adopt`, `docs/modules-and-packs.md` says how to get the pack back to its releases.
- Files you changed in a pack's folder are not in the new release, which goes into a folder of its own. The update now names them, so you can copy them out: a later update removes the old folder.
