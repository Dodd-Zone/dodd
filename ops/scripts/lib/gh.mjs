// Run the GitHub CLI from a maintenance script. DODD_GH_BIN names a Node script to
// run instead of gh (self-tests use a fake one, so they never reach GitHub).
// DODD_GH_ACCOUNTS picks the account per target owner (packages/core-lib/src/gh-accounts.mjs).
// gh starts from the core's folder, not the caller's: name files by their full path.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ghEnvFor } from '../../../packages/core-lib/src/gh-accounts.mjs';

// spawnSync kills a command that prints more than 1 MB unless told otherwise (ENOBUFS). GitHub's comparison of an
// old base with `stage` is larger than that: it lists up to 300 changed files with their patches on any page size.
const MAX_ANSWER = 1 << 28;
const CORE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

function start(args, { env, ...options }) {
  const all = { encoding: 'utf8', env, maxBuffer: MAX_ANSWER, windowsHide: true, ...options };
  return env.DODD_GH_BIN ? spawnSync(process.execPath, [env.DODD_GH_BIN, ...args], all) : spawnSync('gh', args, { ...all, cwd: CORE_ROOT });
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
