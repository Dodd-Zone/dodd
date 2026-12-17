---
type: Changed
summary: "Release files publish without macOS when its build fails or gets no GitHub runner — Windows and Linux are no longer held back."
---

## What changed

`release-artifacts.yml` treats `darwin-arm64` as optional, while `win32-x64` and `linux-x64` stay required. GitHub's macOS arm64 runners are often unavailable: v0.62.0's macOS build was cancelled three times with no runner, and because every platform was required, the release got no files at all. Now the release publishes the Windows and Linux files and `SHA256SUMS` for them, with a warning. Re-running the `build (darwin-arm64)` job, or all jobs, on that run later adds the macOS files and a new `SHA256SUMS`. A Mac install finds no artifact for a release without macOS files.

## Upgrade steps

None.
