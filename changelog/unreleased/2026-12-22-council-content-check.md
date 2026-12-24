---
type: Added
summary: "For people who work on Dodd: a council PASS now needs a clean word-list check of every commit of the pull request and of its branch name."
---

## What changed
- **Before a PASS:** `council-status.mjs` checks each commit's files and file names, the commit messages and people, and the title and body, against the private word list of the machine it runs on. It records a PASS only when the result is clean. Whatever could not be checked completely is no approval. FIX and HOLD need no check.
- Files that a merge takes in from the target branch are not read again. A listed word in the name of the head branch ends as not checked.
- **New command:** `council-scan.mjs --repo <owner/name> --pr <n> --sha <head>` does the same and posts nothing. The pull request is read as data and none of it is run.
- **Result:** one small file per pull request in `<workspace>/.dodd/cache/council-scan/`, used again for the same head. Its format is in `docs/shipping.md`, "Content check before a PASS".
- **Before a push:** `leak-scan.mjs --push [--base <remote>/<branch>]` reads every commit of the current branch that the base (`origin/stage`) does not have, and the branch name. The base is a fetched branch of a remote; without one it fails.
- **Limits:** a branch can have up to 20,000 file versions, 300 MB together. What is over that ends as "not checked".
- **Leak scan:** an invalid line in the word list is reported without quoting it. An unknown argument ends it with exit code 2; before, it was ignored.

## Upgrade steps
- **Before:** only on a machine that records council verdicts with `council-status.mjs`: set `LEAK_SCAN_DENYLIST_FILE` to the full path of your private word list (a UTF-8 text file outside every repository, one word per line) and `LEAK_SCAN_DENYLIST_MIN_TERMS` to the number of words in it, for example as user environment variables. `DODD_HOME` must name the workspace. Without them `council-status.mjs` refuses a PASS and says which setting is missing.
- **Optional:** before you push a branch to a public repository, run `node <core>/ops/scripts/leak-scan.mjs --root <checkout> --push --base <remote branch> --require-denylist`.
- **Verify:** on such a machine, `node <core>/ops/scripts/council-scan.mjs --repo <owner/name> --pr <n> --sha <head>` for an open pull request of yours prints `clean`.
