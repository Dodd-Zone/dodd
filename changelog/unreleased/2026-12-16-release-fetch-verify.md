---
type: Added
summary: "fetch-release.mjs downloads and verifies a release artifact from GitHub Releases or a local folder: tag on main, SHA-256 against SHA256SUMS, the manifest asset against the tarball's copy, an advisory attestation check, and a receipt."
---

## What changed
- New `ops/scripts/lib/release-fetch.mjs` (`fetchRelease`) and `ops/scripts/fetch-release.mjs`: find a `Dodd-Zone` release through the GitHub Releases API (no sign-in needed; a `GH_TOKEN`, `GITHUB_TOKEN` or `gh auth token` is used when present, for the API only), check that its tag's commit is on `main` (compare API), pick this platform's tarball, download it with resume into `<org>/versions/cache/`, and check the manifest asset and the tarball against `SHA256SUMS` and the API's asset digests. `gh attestation verify` runs when gh is installed and signed in; otherwise the result is `not-checked` (advisory). Only then is the tarball gunzipped (bounded by its manifest) and read: its `dodd-release.json` must equal the manifest asset and its files the manifest's. A `receipt.json` records what was checked. `--from <folder>` does the same offline.
- Nothing installs from it yet: the versions layout's install step and `dodd update` use it in a later release. docs/shipping.md, "Upgrading", "Release artifacts from GitHub".
