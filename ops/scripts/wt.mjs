#!/usr/bin/env node
// dodd wt: the Worktrees pack's `wt` command (docs/modules-and-packs.md,
// "Pack commands"). Without the pack, or with it turned off, it says so and
// exits 2.
//   node ops/scripts/wt.mjs help
import { isMainModule } from "../../packages/core-lib/src/is-main.mjs";
import { packCommandMain } from "./lib/pack-command-shim.mjs";

export const WT_MISSING = "the Worktrees pack is not installed or is off";
export const WT_PACK = "worktree-monitoring";

if (isMainModule(import.meta.url)) {
  // Only the Worktrees pack may provide `dodd wt`.
  process.exitCode = await packCommandMain("wt", process.argv.slice(2), { missing: WT_MISSING, pack: WT_PACK });
}
