---
type: Changed
summary: "Faster cold content-index rebuilds — skip redundant per-file savepoints and temp visibility bookkeeping on clean resets, fix 24h periodic refresh on populated indexes, and add bounded concurrent async rebuild and search (`rebuildContentIndexAsync`, `searchContentAsync`) used by MCP `content_search`."
---

## What changed

- Separated clean table resets (`reset`) from periodic 24-hour full scans (`full`) in `packages/content-index/src/index.ts`. Clean resets now skip the temporary `visible` table, stale-row sweep, and per-file savepoints while preparing and validating each document before any SQLite write so SQLite errors propagate and roll back the outer transaction atomically.
- Fixed 24-hour periodic full refreshes on populated indexes (`!reset && full`) so existing rows are replaced cleanly while preserving unreadable-directory visibility behavior.
- Added bounded concurrent async rebuild and search (`rebuildContentIndexAsync` and `searchContentAsync`, concurrency 8 in 32-file overlapped batches, with per-workspace in-process queueing so parallel calls share the warm index instead of racing the on-disk lock) preserving identical per-file `realpath`, `lstat`, `O_NOFOLLOW`, `fstat`, post-read verification, UTF-8/NUL checks, YAML parsing, rollback durability, witness publication, and cross-process warm search sharing.
- Configured a 32 MiB connection-local SQLite `cache_size` during full scans and eliminated double-buffer copies, per-file `TextDecoder` allocations, redundant ASCII locale-lowering, and unnecessary link regex scans.
- Wired MCP `content_search` (`services/mcp/src/content-tools.ts`) to `searchContentAsync` while keeping existing synchronous exports (`rebuildContentIndex`, `searchContent`, `readContent`, `indexedNonmatches`) compatible.
- Added regression coverage in `packages/content-index/src/selftest.ts` and `services/mcp/src/selftest.ts` for async rebuild parity, parallel cold/warm/edit and index-adoption searches, 24-hour periodic refresh (sync and async), failed reads and link boundaries, mid-refresh SQLite rollback durability, active lock refusal, and cross-process adoption.
