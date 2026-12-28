---
type: Security
summary: "An install or update without the GitHub CLI now also asks GitHub whether the downloaded file was built by Dodd's own release workflow, and stops when it was not."
---

## What changed

- With `gh` signed in nothing changes: it checks the signature, and the result is `verified`.
- Without it, GitHub's public list of attestations must name the file, the release workflow, the tag and its commit. The result is `listed`, because the signature is not checked. Before, the
  download went on without this question.
- If GitHub gives no answer, the install or update stops and keeps the download for the next run. This needs one more of the 60 requests an hour that GitHub allows without a sign-in.
