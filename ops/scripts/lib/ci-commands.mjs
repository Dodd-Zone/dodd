// The commands CI runs, read from .github/workflows/ci.yml: every single-line
// `- run: <command>` step, without `pnpm install` (the checkout is installed
// already). Block steps (`run: |`, the leak-scan and changelog jobs) are not
// `- run:` lines and are not included; ci-local.mjs runs the leak scan itself.
// Used by release.mjs --prepare (the full replay) and ci-local.mjs (the same
// list for a profile's verify.full), so the two cannot drift apart.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { runPnpm } from './pnpm.mjs';

export const CI_FILE = path.join('.github', 'workflows', 'ci.yml');

/** The `- run:` commands of a workflow's text, in order, minus `pnpm install`. */
export function parseCiCommands(text) {
  return [...String(text).matchAll(/^\s*- run: (.+)$/gm)]
    .map((m) => m[1].trim())
    .filter((c) => c && !/^pnpm install\b/.test(c));
}

/** The CI commands of the checkout at `dir`; throws when it has no ci.yml. */
export function ciCommands(dir) {
  const file = path.join(dir, CI_FILE);
  if (!fs.existsSync(file)) throw new Error(`no ${file}: nothing to check with`);
  return parseCiCommands(fs.readFileSync(file, 'utf8'));
}

/**
 * Run one CI command in `cwd` with output to this terminal; returns its exit
 * code. `pnpm` goes through lib/pnpm.mjs (pnpm.cmd/ps1 are unreliable on
 * Windows), `node` is this Node. Arguments are split on whitespace, as the
 * commands in ci.yml are written (no quoting).
 */
export function runCiCommand(command, { cwd, env } = {}) {
  const [bin, ...args] = command.trim().split(/\s+/);
  if (bin === 'pnpm') return runPnpm(args, { cwd, env });
  const r = spawnSync(bin === 'node' ? process.execPath : bin, args, { cwd, env, stdio: 'inherit' });
  if (r.error) {
    console.error(`  could not run ${bin}: ${r.error.message}`);
    return 1;
  }
  return r.status ?? 1;
}
