// Run the GitHub CLI from a maintenance script. DODD_GH_BIN names a Node script to
// run instead of gh (self-tests use a fake one, so they never reach GitHub).
// DODD_GH_ACCOUNTS picks the account per target owner (packages/core-lib/src/gh-accounts.mjs).
import { spawnSync } from 'node:child_process';
import { ghEnvFor } from '../../../packages/core-lib/src/gh-accounts.mjs';

// spawnSync kills a command that prints more than 1 MB unless told otherwise (ENOBUFS). GitHub's comparison of an
// old base with `stage` is larger than that: it lists up to 300 changed files with their patches on any page size.
const MAX_ANSWER = 1 << 28;

/** gh <args> → { status, stdout, stderr }; status null when gh could not start. */
export function runGh(args, { env: base = process.env, input, timeoutMs = 30000 } = {}) {
  const env = ghEnvFor(args, base);
  const fake = env.DODD_GH_BIN;
  const r = fake
    ? spawnSync(process.execPath, [fake, ...args], { encoding: 'utf8', env, input, timeout: timeoutMs, maxBuffer: MAX_ANSWER, windowsHide: true })
    : spawnSync('gh', args, { encoding: 'utf8', env, input, timeout: timeoutMs, maxBuffer: MAX_ANSWER, windowsHide: true });
  if (r.error) return { status: null, stdout: '', stderr: r.error.message };
  return { status: r.status, stdout: r.stdout || '', stderr: r.stderr || '' };
}
