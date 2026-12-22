---
type: Security
summary: "The staging copy leaves out this PC's remote-access folder — `staging.mjs refresh` no longer copies `.dodd/remote/` or `.dodd/run/` (what the running programs write about themselves) into the staging workspace, and `staging-keep.txt` cannot bring them back."
---

## What changed

- `staging.mjs refresh` names the folders it left out, and the entries of `staging-keep.txt` it did
  not keep for this reason.
- Folders named `remote` or `run` anywhere else in the workspace are copied as before.

## Upgrade steps

- **After:** if you use a staging copy, run `node ops/scripts/staging.mjs refresh` once after the
  upgrade: it replaces the copy an older version made, which still has these folders.
