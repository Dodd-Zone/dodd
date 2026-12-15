// Claude Code hook (Stop), and the verify step of the Antigravity Stop hook
// (agy-hook.mjs imports `decide` and `workspace`): run the Worktrees pack's
// `wt hook-stop`, which runs `wt verify --quick --if-changed` in the session's
// worktrees and may block the stop on a failure. The logic lives in the pack
// (dodd-pack-worktree-monitoring, src/verify-hook.mjs); this shim passes the Stop
// payload to `dodd wt hook-stop`, which finds the pack through the pack gate.
//
// Fail open, always: no workspace, no Worktrees pack (or one that is off), a
// pack error, unreadable output or a timeout allows the stop.
//   DODD_VERIFY_ON_STOP=0          off
//   DODD_VERIFY_TIMEOUT_S=<sec>    the pack's deadline for one worktree (passed through)

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { isMainModule } from "../../../packages/core-lib/src/is-main.mjs";

/** `dodd wt`: runs only the Worktrees pack's `wt` command. */
const WT_SHIM = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "ops", "scripts", "wt.mjs");
/** Below the hook's own 600 s timeout in hooks.json. */
const DEADLINE_MS = 590_000;

const isDir = (p) => {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
};

/** The workspace: DODD_HOME (or JARVIS_HOME) when it has content/, else the nearest folder above cwd with dodd.config.yaml and content/. */
export function workspace(cwd, env) {
  const homeVar = env.DODD_HOME || env.JARVIS_HOME;
  if (homeVar && isDir(path.join(homeVar, "content"))) return path.resolve(homeVar);
  let dir = cwd ? path.resolve(cwd) : null;
  while (dir) {
    if ((fs.existsSync(path.join(dir, "dodd.config.yaml")) || fs.existsSync(path.join(dir, "jarvis.config.yaml"))) && isDir(path.join(dir, "content"))) return dir;
    const up = path.dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  return null;
}

/**
 * Decide for one Stop payload: the hook's JSON output, or null for none. Runs `dodd wt hook-stop`
 * (ops/scripts/wt.mjs), which finds the Worktrees pack through the pack gate and gives its command
 * the payload on stdin; without the pack, or with it off, that exits 2 and the stop is allowed.
 * Synchronous, and this process loads no dependency, so a broken install never breaks the hook.
 */
export function decide(input, env = process.env) {
  if (env.DODD_VERIFY_ON_STOP === "0") return null;
  const home = workspace(input?.cwd || process.cwd(), env);
  if (!home) return null;
  const run = spawnSync(process.execPath, [WT_SHIM, "hook-stop", "--home", home], {
    input: JSON.stringify(input ?? {}),
    env: { ...env, DODD_HOME: home },
    encoding: "utf8",
    windowsHide: true,
    timeout: DEADLINE_MS,
    maxBuffer: 16 * 1024 * 1024,
  });
  // The pack's own notes (a verify that could not run, a cap reached) stay visible; the
  // "not installed or is off" refusal is expected without the pack and is not repeated.
  if (run.stderr && run.status !== 2) process.stderr.write(run.stderr);
  if (run.error || run.status !== 0 || !run.stdout?.trim()) return null;
  try {
    const out = JSON.parse(run.stdout);
    return out && typeof out === "object" ? out : null;
  } catch {
    return null;
  }
}

function readStdin() {
  return new Promise((resolve) => {
    let data = "";
    const done = () => resolve(data);
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (c) => (data += c));
    process.stdin.on("end", done);
    process.stdin.on("error", done);
    setTimeout(done, 2000).unref();
  }).finally(() => process.stdin.destroy());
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
