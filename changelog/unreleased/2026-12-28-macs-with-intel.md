---
type: Added
summary: "Dodd installs on Macs with Intel too — each release now has a build for them, as for Apple silicon. Setup needs the next version of the npm tool for it."
---

## What changed

- `release-artifacts.yml` builds, checks and starts `darwin-x64` on GitHub's Intel Mac. Like `darwin-arm64` it is optional: a release goes out without it when GitHub has no free machine or the build fails, with a warning.
- GitHub ends its Intel Macs some day, and Apple's newer systems no longer support them. The build ends then, too; an installed Dodd keeps working.
