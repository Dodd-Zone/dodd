---
type: Added
summary: "fetch-release.mjs downloads and verifies a release artifact from GitHub Releases or a local folder: tag on main, SHA-256 against SHA256SUMS, the manifest asset against the tarball's copy, an advisory attestation check, and a receipt."
---

## What changed
- New `ops/scripts/lib/release-fetch.mjs` (`fetchRelease`) and `ops/scripts/fetch-release.mjs`: find a `Dodd-Zone` release through the GitHub Releases API (no sign-in needed; a `GH_TOKEN`, `GITHUB_TOKEN` or `gh auth token --hostname github.com` is used when present, for the API only), check that its tag's commit is on `refs/heads/main` (compare API), pick this platform's tarball, download it with resume into `<org>/versions/cache/`, and check `SHA256SUMS`, the manifest asset and the tarball against the API's asset digests and the sums. `gh attestation verify` runs when gh can (installed, new enough, a token); otherwise the result is `not-checked` (advisory), and any other result that is not verified stops the fetch. Only then is the tarball gunzipped (bounded by its manifest) and read: its `dodd-release.json` must equal the manifest asset and its entries the manifest's files. One run at a time per artifact (a lock file); `receipt.json` is removed when a run starts and written only when every check passed, and files that failed a check are deleted. `--from <folder>` does the same offline.
- Nothing installs from it yet: the versions layout's install step and `dodd update` use it in a later release. docs/shipping.md, "Upgrading", "Release artifacts from GitHub".
