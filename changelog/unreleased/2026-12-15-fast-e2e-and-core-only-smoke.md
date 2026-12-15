---
type: Changed
summary: "Speed up dashboard e2e and core-only smoke with pooled servers/browsers, LPT spec pool, streaming hydration check, and build reuse"
---

## What changed
- `apps/control-plane/next.config.mjs`: adds opt-in `DODD_SKIP_BUILD_TYPECHECK=1` for disposable e2e/smoke builds (normal `pnpm build` and `pnpm -r typecheck` remain full-strict).
- `ops/scripts/lib/dashboard-harness.mjs`: reduces `/api/health` poll interval to 100 ms, adds `buildDashboardAsync()`, and adds `launchBrowserServer()` for shared Chromium reuse.
- `apps/control-plane/e2e/run.mjs`, `lib/spec.mjs`, `lib/page.mjs`, `00-assertions-selftest.spec.mjs`, `02-capture-triage.spec.mjs`: runs specs through a bounded longest-first worker pool with shared Chromium servers and pooled `ro`/`rw` servers, overlaps workspace generation with `next build`, boots servers and browsers in parallel, waits for Next.js streaming chunks (`[hidden][id^='S:']`) in `HYDRATED` with tighter settle polling, parallelizes assertion self-tests, and waits for `?note=` URL commit before triaging in `02-capture-triage`.
- `ops/scripts/core-only-smoke.mjs` & `.github/workflows/ci.yml`: adds `--reuse-build` (reusing `.next` right after `pnpm --filter @dodd/control-plane build`), polls health at 100 ms, and fetches page routes concurrently.
