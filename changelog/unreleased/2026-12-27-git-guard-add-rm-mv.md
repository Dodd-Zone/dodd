---
type: Fixed
summary: "The git guard also stops `git add`, `rm`, `mv`, `update-ref`, `checkout-index`, `submodule update` and other commands that write to a protected checkout or a base clone."
---

## What changed
- **Also stopped:** `stage`, `read-tree`, `update-index`, `symbolic-ref` that sets a ref, `bisect`, `notes` and `replace` that write, `sparse-checkout`, `submodule add`, `init`, `deinit`, `sync` and the like, `merge-file`, `mergetool`, `merge-index`, the merge helpers, `filter-branch`, `fast-import`, `quiltimport`, `citool`, `refs migrate` and `replay`.
- **Still free:** forms that only read, such as `submodule status`, `ls-files`, `symbolic-ref HEAD`, `bisect log` and `add`, `rm` or `mv` with `--dry-run`. Dodd's own scripts are not affected.

## Upgrade steps
- **After:** start a new Claude Code, Codex or Antigravity session, so that it uses the updated guard.
