---
type: Added
summary: "Dodd installs on Macs with Intel too — releases now have a build for them, as for Apple silicon. Setup needs an npm tool after 0.2.1 for it."
---

## What changed

- `release-artifacts.yml` builds, checks and starts `darwin-x64` on GitHub's Intel Mac. A release waits for it, as for `darwin-arm64`. If one has to go out without files for Macs, its text on GitHub says so.
- GitHub ends its Intel Macs some day, and Apple's newer systems no longer support them. The build ends then, too; an installed Dodd keeps working, but gets no more updates.
