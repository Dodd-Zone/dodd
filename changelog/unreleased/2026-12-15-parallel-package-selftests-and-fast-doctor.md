---
type: Changed
summary: "Parallelize package selftests and pnpm -r typecheck, run Doctor tool and health probes concurrently, and export in-process pack-grant CLI helper"
---

## What changed
- `.npmrc`: sets `sort=false` and `workspace-concurrency=8` so `pnpm -r typecheck` runs `@dodd/control-plane` immediately in parallel with library packages instead of waiting on topological waves.
- `ops/scripts/run-scripts.mjs` & package `selftest` scripts (`@dodd/control-plane`, `@dodd/tasks`, `@dodd/mcp`, `@dodd/project-context`, `@dodd/lessons`, `@dodd/activation`): adds a bounded concurrent script runner (default concurrency 4-6) while keeping every selftest file explicit in `package.json` for CI path selection.
- `packages/tasks/src/pack-grant-cli.ts` & `pack-grant-cli.selftest.ts`: exports `runCli()` for in-process CLI testing while keeping end-to-end `dodd.mjs pack-grant` subprocess tests for list, preview, apply, and usage exits.
- `ops/scripts/lib/pnpm.mjs`, `ops/scripts/doctor.mjs`, & `ops/scripts/doctor-install.selftest.mjs`: adds `capturePnpmAsync()`, runs Doctor's tool probes (`git`, `pnpm`, `claude`) and dashboard/MCP health probes concurrently without changing output order, and runs independent `doctor-install` selftest scenarios concurrently.
