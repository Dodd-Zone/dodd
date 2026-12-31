---
type: Fixed
summary: "For maintainers: when a release stops, the advice says before a run is repeated or waited for that it may publish without files for Macs."
---

## What changed
- `release.mjs --finish` says so when a run was started `publish without Mac`, or when GitHub does not tell how it was started: the release then has no files for Macs, and that can't be undone.
- A newer run that was cancelled is no longer offered to repeat while another run still goes.
- A run that is just ending is no longer called stuck.
- A run of more than five minutes whose release shows a moment late is no longer reported as never started.
- The line about a run older than 7 days begins with "if".
