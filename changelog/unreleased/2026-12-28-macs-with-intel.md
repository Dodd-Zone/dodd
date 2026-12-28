---
type: Added
summary: "Dodd installs on Macs with Intel too — releases now have a build for them when GitHub has a free Mac, as for Apple silicon. Setup needs an npm tool after 0.2.1 for it."
---

## What changed

- `release-artifacts.yml` builds, checks and starts `darwin-x64` on GitHub's Intel Mac. Like `darwin-arm64` it is optional: a release goes out without it when GitHub has no free machine or the build fails, with a warning.
- GitHub ends its Intel Macs some day, and Apple's newer systems no longer support them. The build ends then, too; an installed Dodd keeps working, but gets no more updates.
