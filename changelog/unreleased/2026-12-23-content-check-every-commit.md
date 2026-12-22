---
type: Changed
summary: "The content check reads every commit of a pull request and its branch name — council-scan.mjs, and with it a council PASS, covers each commit, and the new leak-scan.mjs --push reads the same of your branch before a push"
---

## What changed
- **Content check before a PASS:** `council-scan.mjs` reads the files and file names of each commit of the pull request, besides messages, people, title and body. Files that a merge takes in from the target branch are not read again. A listed word in the name of the head branch ends as not checked. Limits and exit codes are the same.
- **Results:** saved results are made again once after the upgrade. A content that only an earlier commit has is named `/commit/<sha>/tree/<path>` or `/commit/<sha>/file/<n>` (`docs/shipping.md`, "Content check before a PASS").
- **New mode of the leak scan:** `leak-scan.mjs --push [--base <remote>/<branch>]` reads every commit of the current branch that the base (`origin/stage`) does not have, and the branch name. The base is a fetched branch of a remote; without one it fails.
- **Unknown arguments:** `leak-scan.mjs` ends with exit code 2 on an argument it does not know. Before, it ignored it.

## Upgrade steps
- **Optional:** before you push a branch to a public repository, run `node <core>/ops/scripts/leak-scan.mjs --root <checkout> --push --base <remote branch> --require-denylist`.
