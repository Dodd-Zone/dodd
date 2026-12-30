---
type: Changed
summary: "A new release appears only when its files are built and tested — before, it was public for 10 to 30 minutes without files, or for good when a build failed."
---

## What changed
- For you nothing changes: Dodd offers a release as before, but there is no longer a time when setup finds a release without
  files for your system.
- A release has files for Windows, Linux and Macs. If one had to go out without files for Macs, its text on GitHub says so, and
  a Mac keeps the release it has.
- For maintainers: `release.mjs --finish` pushes the tag, makes a draft and waits until `release-artifacts.yml` has published it
  (`--release-timeout <minutes>`, 60 by default). If something fails, it says what stands and how to go on, and the same command
  goes on from there. The workflow can also be started by hand on the tag, with `publish` or `publish without Mac`.
- Snapshots for other repositories (`release.publishRepos`) go out after the release, not before it.
