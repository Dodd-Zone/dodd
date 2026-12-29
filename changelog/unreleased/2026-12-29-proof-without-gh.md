---
type: Security
summary: "An update without the GitHub CLI now also asks GitHub's public list whether the downloaded file was built by Dodd's own release workflow, and stops when the list names another build or none. The signature is not checked."
---

## What changed

- With `gh` signed in nothing changes: it checks the signature, and the result is `verified`.
- Without it, GitHub's public list of attestations must name the file, the release workflow, the tag and its commit. The result is `listed`, because the signature is not checked. Before, the
  download went on without this question.
- If GitHub answers in a form that Dodd does not know, the update goes on, and the result is `not-checked`.
- The first install (`npx @dodd-zone/dodd setup`) does not ask yet: version 0.2.1 of the command line tool records `not-checked`.
- If GitHub gives no answer, the update stops and keeps the download for the next run. This needs one more of the 60 requests an hour that GitHub allows without a sign-in.
- A connection to GitHub's API that breaks is asked again once, also in the search for updates and with `gh`.
