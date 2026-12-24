---
type: Fixed
summary: "Release checks work with a downloaded core — the pack and prod checks before a release no longer skip a folder without .git."
---

## What changed
`release.mjs --prepare` checks a downloaded core or pack against its own release manifest and install receipt: the pack compatibility check and the prod upgrade plan. What can't be checked (a damaged folder, a folder that is neither a checkout nor a release, a link that leads nowhere, a missing module root) is shown as **NOT CHECKED** with the reason, in the output and at the top of the release PR. As with every evidence row, this does not stop the release.
