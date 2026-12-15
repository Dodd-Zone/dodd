// Run pnpm from a maintenance script. On Windows, npm's shims for pnpm 11+ call
// an extensionless file when pnpm's own install step was skipped (npm
// ignore-scripts): pnpm.cmd fails and pnpm.ps1 does nothing and reports success.
// pnpm's Node entry point works either way, so it is used whenever it exists.
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

function entryPoint() {
  const candidates = [];
  if (process.env.APPDATA) candidates.push(path.join(process.env.APPDATA, 'npm', 'node_modules', 'pnpm', 'bin', 'pnpm.mjs'));
  if (process.env.npm_config_prefix) candidates.push(path.join(process.env.npm_config_prefix, 'node_modules', 'pnpm', 'bin', 'pnpm.mjs'));
  return candidates.find((p) => fs.existsSync(p)) || null;
}

// pnpm.cmd (npm's shim, or a standalone install) needs the shell on Windows. Node 24+
// warns when an argument list comes with shell: true (DEP0190: the arguments are
// joined unescaped), so on Windows the command goes as one string, each argument quoted.
const winQuote = (a) => (/^[\w.:=@/\\,+-]+$/.test(a) ? a : `"${String(a).replace(/"/g, '""')}"`);
function spawnFallback(args, opts) {
  if (process.platform !== 'win32') return spawnSync('pnpm', args, opts);
  return spawnSync(['pnpm.cmd', ...args.map(winQuote)].join(' '), { ...opts, shell: true });
}

/** Run pnpm with `args` in `cwd`, output to this terminal. Returns the exit code. */
export function runPnpm(args, { cwd, env } = {}) {
  const entry = entryPoint();
  const r = entry
    ? spawnSync(process.execPath, [entry, ...args], { cwd, env, stdio: 'inherit' })
    : spawnFallback(args, { cwd, env, stdio: 'inherit' });
  if (r.error) throw new Error(`could not run pnpm: ${r.error.message}`);
  return r.status ?? 1;
}

/** Run pnpm and capture its output instead: { status, output } (stdout and stderr together). */
export function capturePnpm(args, { cwd, env } = {}) {
  const entry = entryPoint();
  const r = entry
    ? spawnSync(process.execPath, [entry, ...args], { cwd, env, encoding: 'utf8' })
    : spawnFallback(args, { cwd, env, encoding: 'utf8' });
  if (r.error) return { status: null, output: r.error.message };
  return { status: r.status ?? 1, output: `${r.stdout || ''}${r.stderr || ''}` };
}

/** Async version of capturePnpm so callers can overlap pnpm probes with other subprocesses. */
export function capturePnpmAsync(args, { cwd, env } = {}) {
  const entry = entryPoint();
  const child = entry
    ? spawn(process.execPath, [entry, ...args], { cwd, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    : process.platform !== 'win32'
      ? spawn('pnpm', args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] })
      : spawn(['pnpm.cmd', ...args.map(winQuote)].join(' '), { cwd, env, shell: true, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  return new Promise((resolve) => {
    let out = '';
    child.stdout?.setEncoding('utf8');
    child.stderr?.setEncoding('utf8');
    child.stdout?.on('data', (c) => { out += c; });
    child.stderr?.on('data', (c) => { out += c; });
    child.on('error', (err) => resolve({ status: null, output: err.message }));
    child.on('close', (code) => resolve({ status: code ?? 1, output: out }));
  });
}
