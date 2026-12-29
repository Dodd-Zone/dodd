// Run the GitHub CLI from a maintenance script. DODD_GH_BIN names a Node script to
// run instead of gh (self-tests use a fake one, so they never reach GitHub).
// DODD_GH_ACCOUNTS picks the account per target owner (packages/core-lib/src/gh-accounts.mjs).
// gh starts from the core's folder, not the caller's: name files by their full path.
import { spawnSync } from '../../../packages/core-lib/src/child-process.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ghEnvFor } from '../../../packages/core-lib/src/gh-accounts.mjs';
import { ghStart } from '../../../packages/core-lib/src/program-paths.mjs';

// spawnSync kills a command that prints more than 1 MB unless told otherwise (ENOBUFS). GitHub's comparison of an
// old base with `stage` is larger than that: it lists up to 300 changed files with their patches on any page size.
const MAX_ANSWER = 1 << 28;
const CORE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

let limit = { at: Infinity, now: Date.now };
/** Everything this process starts through waitAtMost has to end by <at> on the clock <now>: for a job that must end in time. endBy() lifts it. */
export const endBy = (at = Infinity, now = Date.now) => { limit = { at, now }; };
/** <ms>, or what is left until the limit of endBy when that is less. Never 0: spawnSync takes that for "no limit". */
export const waitAtMost = (ms) => Math.max(1, Math.min(ms, limit.at - limit.now()));

function start(args, { env, timeout = 30_000, ...options }) {
  const all = { encoding: 'utf8', env, maxBuffer: MAX_ANSWER, windowsHide: true, timeout: waitAtMost(timeout), ...options };
  return env.DODD_GH_BIN ? spawnSync(process.execPath, [env.DODD_GH_BIN, ...args], all) : spawnSync(ghStart(env).command, args, { ...all, cwd: CORE_ROOT });
}

/** The token of a gh account, for ghEnvFor. */
function tokenOf(account) {
  const r = start(['auth', 'token', '--user', account], { env: process.env });
  return r.status === 0 ? r.stdout.trim() : '';
}

/** gh <args> → { status, stdout, stderr }; status null when gh could not start. */
export function runGh(args, { env: base = process.env, input, timeoutMs = 30000 } = {}) {
  const r = start(args, { env: ghEnvFor(args, base, tokenOf), input, timeout: timeoutMs });
  if (r.error) return { status: null, stdout: '', stderr: r.error.message };
  return { status: r.status, stdout: r.stdout || '', stderr: r.stderr || '' };
}
