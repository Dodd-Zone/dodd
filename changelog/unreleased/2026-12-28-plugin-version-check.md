---
type: Fixed
summary: "A release can't go out with a changed plugin under its old version — preparing one now compares the dodd plugin with the last release, and stops with the changed files and the version when the version did not go up."
---

## What changed

- `release.mjs --prepare` checks it before it changes anything. Without an earlier release tag it says "not checked", also in the release pull request.
- The doctor's row "dodd plugin version" no longer calls the hooks different when only their self-tests are.
