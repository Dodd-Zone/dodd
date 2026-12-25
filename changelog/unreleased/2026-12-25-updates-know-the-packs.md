---
type: Fixed
summary: "A typing error in dodd.config.yaml no longer reads as \"no packs installed\", and a folder that is busy for a moment no longer costs the link to the release."
---

## What changed

- `versions.mjs adopt`, `upgrade.mjs`, `update-status.mjs` and the release check stop and name `dodd.config.yaml`
  when it can't be read, or when its `moduleRoots` isn't a list. Before, they went on as if no pack were installed, and `adopt` would have moved the core
  without its packs. `dodd doctor` says that the packs are not known.
- On Windows, `versions.mjs adopt` and `rollback` try again when a virus scanner holds a release folder for a moment.
  Before, the link to the core or to a pack could stay away.
- When GitHub's command `gh` fails once to give the token of an account named in `DODD_GH_ACCOUNTS`, the next call asks
  again. Before, a program that keeps running used the active account until its restart.
- `dodd doctor` compares a replaced SQLite file with the one that the installer recorded, and reports another one.
  `ensure-native.mjs` records its repair now also when you run it by hand, as doctor and the docs say.
