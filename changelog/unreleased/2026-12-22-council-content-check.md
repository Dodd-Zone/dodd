---
type: Added
summary: "A council PASS now also needs a clean check of the pull request's content — council-status.mjs checks the exact head against the private word list of the machine it runs on, and the new council-scan.mjs runs the same check as a command"
---

## What changed
- **Before a PASS:** `council-status.mjs` checks the changed files, commit messages, authors, title and body of the exact head and records a PASS only when the result is clean. Whatever could not be checked completely is no approval. FIX and HOLD need no check.
- **New command:** `council-scan.mjs --repo <owner/name> --pr <n> --sha <head>` does the same and posts nothing. The pull request is read as data and none of it is run.
- **Result:** one small file per pull request in `<workspace>/.dodd/cache/council-scan/`, used again for the same head. Its format is in `docs/shipping.md`, "Content check before a PASS".
- **Leak scan:** an invalid line in the word list is reported without quoting it.

## Upgrade steps
- **Before:** only on a machine that records council verdicts with `council-status.mjs`: set `LEAK_SCAN_DENYLIST_FILE` to the full path of your private word list (a UTF-8 text file outside every repository, one word per line) and `LEAK_SCAN_DENYLIST_MIN_TERMS` to the number of words in it, for example as user environment variables. `DODD_HOME` must name the workspace. Without them `council-status.mjs` refuses a PASS and says which setting is missing.
- **Verify:** on such a machine, `node <core>/ops/scripts/council-scan.mjs --repo <owner/name> --pr <n> --sha <head>` for an open pull request of yours prints `clean`.
