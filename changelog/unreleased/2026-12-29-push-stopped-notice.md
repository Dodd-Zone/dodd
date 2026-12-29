---
type: Added
summary: "Overview says when a push of your content was stopped on purpose, why, and what to do."
---

## What changed

- When `commit-content.mjs --push` (the `content-commit` job with its push on, or a run by hand) stops because of what looks like a key, a commit that isn't its own, a remote with other changes, staged files, another branch, a link, a Git hook or a rule of the server, Overview shows an amber notice. It names the file where that is known, never what was found in it.
- The notice goes after the next good push, also after a `git push` by hand from the workspace folder.
- A push that fails for another reason, such as no network, is not a stop on purpose: Overview has other words for it.
