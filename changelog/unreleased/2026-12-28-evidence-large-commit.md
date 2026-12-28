---
type: Fixed
summary: "`evidence.mjs check` reads a commit with many changes from GitHub, such as one that takes in `stage`."
---

## What changed

- Without the commit in the local clone, the check stopped with `STALE_CHECK` and "gh could not run (ENOBUFS)" when GitHub's answer was larger than 1 MB. It now takes up to 64 MB.
