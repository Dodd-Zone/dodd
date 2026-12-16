---
type: Added
summary: "Each published core release gets tested, attested artifacts for win32-x64, linux-x64 and darwin-arm64, with a combined SHA256SUMS."
---

## What changed
- `.github/workflows/release-artifacts.yml` runs when a GitHub release is published (`release.mjs --finish` makes it). On Windows, Linux and macOS runners with Node 24 it builds the artifact from the release tag (`build-artifact.mjs`), checks it the way an install reads it (`artifact-check.mjs`), starts the extracted copy and checks health, every page and doctor (its own `core-only-smoke.mjs --core`), and only when all three platforms pass takes exactly their expected files, attests the tarballs and manifests (Sigstore build provenance) and uploads them and one `SHA256SUMS` (last) to the release. A tag that is not on `main` gets no artifacts.
- A manual run (`workflow_dispatch`) is a dry run of the same build and checks, with no attestation and no upload; with no `tag` it builds the branch it runs on.
- New `ops/scripts/artifact-check.mjs --tag v<X.Y.Z> --tarball <file> --into <new folder>`: checks the tarball and manifest asset against `SHA256SUMS`, extracts into a new folder, checks the manifest inside is the asset and is for that tag, creates the links, verifies every file, then runs the MCP smoke against a copy of the artifact's workspace template.
- Nothing installs from artifacts yet; a git checkout stays the supported install.
