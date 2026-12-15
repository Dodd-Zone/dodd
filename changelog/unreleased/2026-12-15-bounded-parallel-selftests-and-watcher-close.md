---
type: Changed
summary: "Reduce git process overhead in release/provenance checks, close content watchers on teardown, and bound parallel self-tests"
---

## What changed
- `ops/scripts/lib/pack-provenance.mjs`: combines `rev-parse`/`for-each-ref`/`ls-files` calls, hashes tracked release blobs in-process with `node:crypto` (no clean filters), and reads verified `dodd.pack.yaml` and `package.json` from disk, cutting `verifyRelease()` from ~13 git spawns to ~4–5.
- `ops/scripts/lib/releases.mjs`: fetches tags and `origin/main` in one `git fetch` call (falling back to separate calls for exact error diagnostics), resolves main refs with a single `for-each-ref`, and checks tag reachability with one `git tag --merged` instead of per-tag `merge-base` calls.
- `apps/control-plane/lib/content-watch.ts`: adds `closeContentWatchers()` and auto-closes a watcher when its watched root disappears, fixing the `sessions-extra-homes.selftest.ts` exit hang.
- `ops/scripts/ci-parallel-selftests.mjs` & `ops/scripts/pipeline.selftest.mjs`: bounds parallel self-test concurrency with longest-first ordering (`DODD_SELFTEST_CONCURRENCY`), removes 6 suites duplicated in `@dodd/control-plane selftest`, and runs independent `pipeline.selftest.mjs` sections concurrently.
