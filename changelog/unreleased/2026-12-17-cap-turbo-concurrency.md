---
type: Changed
summary: "Typecheck and build run 2 turbo tasks at a time, so several agents no longer start about 10 tsc processes each — turbo.json sets concurrency 2 (override with TURBO_CONCURRENCY or --concurrency), and package tsconfigs keep an incremental cache under node_modules/.cache/tsc."
---

## What changed
- `turbo.json` sets `concurrency` to `"2"` (turbo's default is 10), so `pnpm typecheck`, `pnpm build` and `pnpm dev` start at most 2 tasks at once.
- Ten package `tsconfig.json` files add `incremental` and a `tsBuildInfoFile` under `node_modules/.cache/tsc/`. Repeat `tsc --noEmit` runs only recheck what changed, and errors are still reported on a cached run.
- `.gitignore` ignores `*.tsbuildinfo`.
- `pnpm -r typecheck` (the documented command and the one CI runs) is unchanged and not covered by the cap of 2: pnpm's own runner runs up to 8 at a time (`workspace-concurrency=8` in `.npmrc`).

## Upgrade steps
- **Optional:** to run more tasks at once on a large machine, set `TURBO_CONCURRENCY=<n>` or pass `--concurrency=<n>`.
