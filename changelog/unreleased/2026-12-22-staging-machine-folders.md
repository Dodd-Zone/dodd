---
type: Fixed
summary: "The staging copy leaves out this PC's remote-access folder — `staging.mjs refresh` no longer copies `.dodd/remote/`, or `.dodd/run/` and `.dodd/services/` (what the running programs write about themselves) into the staging workspace, and `staging-keep.txt` cannot bring them back."
---

## What changed

- `staging.mjs refresh` names the folders it left out, and the entries of `staging-keep.txt` it did
  not keep for this reason. It also no longer keeps a file that a link leads to outside the staging copy.
- A `pack-services.mjs stop` on the copy can no longer stop the real workspace's pack services: the copy
  no longer has their process IDs.
- The same holds for an older copy of a workspace inside the workspace (`.dodd/remote/` at any depth).
  Other folders named `remote`, `run` or `services` are copied as before.

## Upgrade steps

- **After:** if you use a staging copy, run `node ops/scripts/staging.mjs refresh` once after the
  upgrade: it replaces the copy an older version made, which still has these folders. If you no longer use
  it, delete the copy instead. In both cases also delete a folder beside it whose name ends in
  `.old`, which an interrupted refresh can leave.
