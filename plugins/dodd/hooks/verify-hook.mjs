// Claude Code hook (Stop), and the verify step of the Antigravity Stop hook
// (agy-hook.mjs imports `decide` and `workspace`): run the Worktrees pack's
// `wt hook-stop`, which runs `wt verify --quick --if-changed` in the session's
// worktrees and may block the stop on a failure. The logic lives in the pack
// (dodd-pack-worktree-monitoring, src/verify-hook.mjs); this shim passes the Stop
// payload to `dodd wt hook-stop`, which finds the pack through the pack gate.
//
// Fail open, always: no workspace, no Worktrees pack (or one that is off), a
// pack error, unreadable output or a timeout allows the stop. A timeout is said:
// the checks did not finish, so an allowed stop is not a pass.
//   DODD_VERIFY_ON_STOP=0          off
//   DODD_VERIFY_TIMEOUT_S=<sec>    the pack's deadline for one worktree (passed through)

import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { isMainModule } from "../../../packages/core-lib/src/is-main.mjs";
import { findWorkspace as workspace } from "../../../packages/lessons/src/find-workspace.mjs";
import { readStdin } from "./hook-input.mjs";

export { workspace };

/** `dodd wt`: runs only the Worktrees pack's `wt` command. */
const WT_SHIM = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "ops", "scripts", "wt.mjs");
/** Below the hook's own 600 s timeout in hooks.json. */
const DEADLINE_MS = 590_000;

/** What the user and the log read when the checks were cut off. */
const timedOut = (ms) =>
  `Dodd: the checks before stopping ran out of time (${Math.round(ms / 1000)} s) and were cut off, so this work is not verified. The stop was allowed. Run \`dodd wt verify --quick\` in the worktree to see the result.`;

/**
 * Decide for one Stop payload: the hook's JSON output, or null for none. Runs `dodd wt hook-stop`
 * (ops/scripts/wt.mjs), which finds the Worktrees pack through the pack gate and gives its command
 * the payload on stdin; without the pack, or with it off, that exits 2 and the stop is allowed.
 * Synchronous, and this process loads no dependency, so a broken install never breaks the hook.
 * Checks cut off at the deadline answer with `systemMessage`, which Claude Code and Codex show the user;
 * a hook's stderr with exit 0 reaches only the debug log.
 */
export function decide(input, env = process.env, { deadlineMs = DEADLINE_MS } = {}) {
  if (env.DODD_VERIFY_ON_STOP === "0") return null;
  const home = workspace(input?.cwd || process.cwd(), env);
  if (!home) return null;
  const run = spawnSync(process.execPath, [WT_SHIM, "hook-stop", "--home", home], {
    input: JSON.stringify(input ?? {}),
    env: { ...env, DODD_HOME: home },
    encoding: "utf8",
    windowsHide: true,
    timeout: deadlineMs,
    maxBuffer: 16 * 1024 * 1024,
  });
  // The pack's own notes (a verify that could not run, a cap reached) stay visible; the
  // "not installed or is off" refusal is expected without the pack and is not repeated.
  if (run.stderr && run.status !== 2) process.stderr.write(run.stderr);
  if (run.error?.code === "ETIMEDOUT") {
    const systemMessage = timedOut(deadlineMs);
    process.stderr.write(`${systemMessage}\n`);
    return { systemMessage };
  }
  if (run.error || run.status !== 0 || !run.stdout?.trim()) return null;
  try {
    const out = JSON.parse(run.stdout);
    return out && typeof out === "object" ? out : null;
  } catch {
    return null;
  }
}

async function main() {
  if (process.env.DODD_VERIFY_ON_STOP === "0") return;
  let input;
  try {
    input = JSON.parse((await readStdin()) || "{}");
  } catch (e) {
    process.stderr.write(`dodd verify-hook: unreadable hook input, allowed (${e.message})\n`);
    return;
  }
  try {
    const out = decide(input, process.env);
    if (out) process.stdout.write(JSON.stringify(out));
  } catch (e) {
    process.stderr.write(`dodd verify-hook: ${e.message}; allowed\n`);
  }
}

if (isMainModule(import.meta.url)) await main();
