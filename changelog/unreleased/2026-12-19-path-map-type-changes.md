---
type: Changed
summary: "A pull request that adds, removes or changes a symlink or submodule, or changes a file's mode, now runs every self-test group, whatever the path (a symlink under docs/ no longer counts as a doc)."
---

## What changed
- `ci-select.mjs` reads the pull request's diff with `git diff --raw --no-renames -z` (`parseRawDiff` in `lib/path-map.mjs`) instead of only the path names, and a path whose change is a symlink (mode 120000) or submodule (160000) added, removed or changed, or a mode change of a file on both sides, selects every group. A path map cannot judge these: the content is a link target or a commit id, not the file the path implies.
- `ci-local.mjs --changed` does the same for staged and unstaged changes, and treats an untracked symlink or an untracked repository of its own as such a change.
- The selectors print the paths that did it.
- `path-map.selftest.mjs` fails if the repository tracks a symlink or a submodule (`git ls-files -s`, mode 120000 or 160000); there are none today, so a link from code into docs/ cannot slip in unnoticed.

No migration is needed. Ordinary file edits, additions and deletions select exactly what they did.
