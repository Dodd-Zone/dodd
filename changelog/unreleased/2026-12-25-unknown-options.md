---
type: Fixed
summary: "An option, word or command that `dodd` doesn't know now gets a message and the help, and nothing else happens"
---

## What changed
- `dodd update --dry-run` ignored the unknown option and updated the install; `dodd sync antigravity` with a typing error wrote
  its files. Every command of `dodd` itself now checks what was typed before it does anything: it names what it doesn't know,
  suggests the option that was probably meant, prints that command's help and ends with exit code 2; `wt`, `hook` and a pack's
  launch adapter check their own.
- `dodd update --json` without `--check` started a real update; it is refused now.
- `dodd <command> --help` and `-h` show that command's options. With `update`, `upgrade`, `versions`, `doctor`, `release` and
  `claude-sync`, the script itself (`node <core>/ops/scripts/update.mjs --help`) shows it too.
- With `--plan --json` the answer stays JSON, with a code and now a `reason`. What follows `--` is passed on unchecked, as before.

## Upgrade steps
- **After:** if a script or scheduled task of yours calls `dodd` with an option that never did anything, it now stops with exit code 2. Remove that option.
