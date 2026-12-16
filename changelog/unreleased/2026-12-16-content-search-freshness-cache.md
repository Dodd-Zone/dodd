---
type: Changed
summary: "Content search read-only freshness cache — avoid repeating full workspace walks on unchanged searches"
---

## What changed
- `@dodd/content-index` now keeps a bounded in-process per-workspace freshness snapshot (`packages/content-index/src/index.ts`, with both per-workspace and global total-entry limits plus idle-TTL sweeping) and uses a read-only fast path on unchanged `searchContent` calls, reusing prepared statements, pre-compiled eligibility policies, and the existing authoritative `refresh()` path whenever files change or state is uncertain.
- Hardened SQLite cache identity with 64-bit `bigint` stat fingerprints, header format/counter inspection, active `-wal`/`-shm`/`-journal` rejection, and per-write `meta.snapshotNonce` + `meta.workspaceHash` verification; untrusted, WAL-mutated, or in-place restored databases trigger a full authoritative rebuild from workspace files, while physically unreadable/corrupt databases fail consistently without retaining stale snapshots.
- Normalized Windows workspace path identity via `realpathSync.native` and case-normalized cache keys, fixed racy-window handling for ordinary and future timestamps without triggering pathological repeat scans, and expanded `packages/content-index/src/selftest.ts` with regression coverage for WAL DML, in-place restore, DB corruption, Windows path casing, future timestamps, and same-tick edits.
