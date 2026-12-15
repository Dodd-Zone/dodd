---
type: Added
summary: "Release artifact builder — build-artifact.mjs packs a tag into a reproducible per-platform tarball with a dodd-release.json manifest"
---

## What changed
- `ops/scripts/build-artifact.mjs --tag vX.Y.Z --out <dir>`: exports the tag, installs and runs `next build`, makes a hoisted production install with the build's `.next`, prunes (`.github/workflows`, `apps/control-plane/e2e`, `.next/cache`, `@next/swc-*`; `--keep-swc` keeps this platform's compiler), and writes `dodd-core-<version>-<platform>-<arch>.tar.gz`, its `.dodd-release.json` and a `.sha256` line.
- `ops/scripts/lib/release-artifact.mjs`: the `dodd.release/1` manifest (every file's path, mode, size and SHA-256, the workspace links, native binaries, what was pruned), a reproducible tar.gz writer and a tar reader, and `verifyTree` to check an installed tree against its manifest offline.
- New self-test `release-artifact.selftest.mjs` (in the parallel self-test job). docs/shipping.md, "Release artifacts", documents the build and the manifest schema.
- Nothing installs from artifacts yet; releases do not publish them yet.
