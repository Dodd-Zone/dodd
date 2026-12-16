---
type: Changed
summary: "Content search freshness cache — avoid repeating full workspace walks on unchanged searches"
---

## What changed
- `@dodd/content-index` now caches a bounded per-workspace directory and file manifest in process (`packages/content-index/src/index.ts`) and validates it synchronously against `lstat` stamps, SQLite file header counters, and workspace eligibility policy on each `searchContent` call instead of re-walking the workspace and re-running `realpath` on every unchanged file.
- Single-file edits, additions, removals, and small directory changes update SQLite surgically without a full rescan; structural changes, link anomalies, unreadable directories, policy/config changes, external database edits, and explicit `rebuildContentIndex` calls fall back to the full authoritative scan.
- Added a racy-clean timestamp guard so immediate same-tick edits (including same-size/same-mtime edits) and directory mutations are re-verified via content digest or directory listing without relying on asynchronous file watchers.
- Added `clearContentIndexCache` for explicit in-process cache cleanup and expanded `packages/content-index/src/selftest.ts` with freshness, visibility, link-boundary, concurrency, workspace-isolation, and cache-eviction regression checks.
