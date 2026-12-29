// Run pnpm from a maintenance script. On Windows, npm's shims for pnpm 11+ call
// an extensionless file when pnpm's own install step was skipped (npm
// ignore-scripts): pnpm.cmd fails and pnpm.ps1 does nothing and reports success.
// pnpm's Node entry point works either way, so it is used whenever it exists.
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from '../../../packages/core-lib/src/child-process.mjs';

function entryPoint(env = process.env) {
  const candidates = [];
  if (env.APPDATA) candidates.push(path.join(env.APPDATA, 'npm', 'node_modules', 'pnpm', 'bin', 'pnpm.mjs'));
  if (env.npm_config_prefix) candidates.push(path.join(env.npm_config_prefix, 'node_modules', 'pnpm', 'bin', 'pnpm.mjs'));
  return candidates.find((p) => fs.existsSync(p)) || null;
}

// pnpm.cmd (npm's shim, or a standalone install) needs the shell on Windows. Node 24+
// warns when an argument list comes with shell: true (DEP0190: the arguments are
// joined unescaped), so on Windows the command goes as one string, each argument quoted.
const winQuote = (a) => (/^[\w.:=@/\\,+-]+$/.test(a) ? a : `"${String(a).replace(/"/g, '""')}"`);
function spawnFallback(args, opts) {
  if (process.platform !== 'win32') return spawnSync('pnpm', args, { ...opts, program: 'pnpm' });
  return spawnSync(['pnpm.cmd', ...args.map(winQuote)].join(' '), { ...opts, program: 'pnpm', shell: true });
}

function spawnPnpmSync(entry, args, opts) {
  return entry ? spawnSync(process.execPath, [entry, ...args], { ...opts, program: 'pnpm' }) : spawnFallback(args, opts);
}

function pinnedVersion(cwd) {
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(path.join(cwd, 'package.json'), 'utf8'));
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw e;
  }
  return /^pnpm@([^+\s]+)(?:\+\S+)?$/.exec(manifest.packageManager)?.[1] ?? null;
}

/** Thrown only by the version probe, before an install can touch node_modules. */
export class PnpmVersionError extends Error {}

export function checkPnpmVersion(cwd, env) {
  const entry = entryPoint(env);
  const required = pinnedVersion(cwd);
  if (required) {
    const probe = spawnPnpmSync(entry, ['--version'], { cwd, env, encoding: 'utf8' });
    const actual = probe.status === 0 ? probe.stdout?.trim() : null;
    if (actual !== required) {
      const detail = actual ? `found ${actual}` : 'could not determine its version';
      throw new PnpmVersionError(`This checkout requires pnpm ${required} (${detail}). Enable Corepack or run npm install --global pnpm@${required}, then retry.`);
    }
  }
  return entry;
}

// npm runs these of a package itself on an install without a package name.
const INSTALL_SCRIPTS = ['pnpm:devPreinstall', 'preinstall', 'install', 'postinstall', 'preprepare', 'prepare', 'postprepare'];

/**
 * Whether a release needs `pnpm install` before it runs. `read(file)` gives a root file's text, or null when it is
 * not there. A pack that ships its bundles and names only devDependencies runs as it is, so installing it needs no
 * pnpm. What can't be read, a workspace (the core) and a package with install scripts of its own are installed.
 */
export function needsPackages(read) {
  if (read('pnpm-lock.yaml') === null) return false;
  if (read('pnpm-workspace.yaml') !== null) return true;
  let pkg;
  try { pkg = JSON.parse(read('package.json')); } catch { return true; }
  if (pkg === null || typeof pkg !== 'object') return true;
  return ['dependencies', 'optionalDependencies', 'peerDependencies'].some((k) => Object.keys(pkg[k] ?? {}).length > 0) || INSTALL_SCRIPTS.some((s) => pkg.scripts?.[s]);
}

/** `pnpm install` from the lock file in a release folder, when the release needs it. */
export function installRelease(dir) {
  const read = (f) => { try { return fs.readFileSync(path.join(dir, f), 'utf8'); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } };
  if (needsPackages(read) && runPnpm(['install', '--frozen-lockfile', '--config.confirm-modules-purge=false'], { cwd: dir }) !== 0) throw new Error(`pnpm install failed in ${dir}`);
}

/** Run pnpm with `args` in `cwd`, output to this terminal. Installs honor that project's pin. */
export function runPnpm(args, { cwd = process.cwd(), env } = {}) {
  const entry = args[0] === 'install' ? checkPnpmVersion(cwd, env) : entryPoint(env);
  const r = spawnPnpmSync(entry, args, { cwd, env, stdio: 'inherit' });
  if (r.error) throw new Error(`could not run pnpm: ${r.error.message}`);
  return r.status ?? 1;
}

/** Run pnpm and capture its output instead: { status, output } (stdout and stderr together). */
export function capturePnpm(args, { cwd, env } = {}) {
  const r = spawnPnpmSync(entryPoint(env), args, { cwd, env, encoding: 'utf8' });
  if (r.error) return { status: null, output: r.error.message };
  return { status: r.status ?? 1, output: `${r.stdout || ''}${r.stderr || ''}` };
}

/** Async version of capturePnpm so callers can overlap pnpm probes with other subprocesses. */
export function capturePnpmAsync(args, { cwd, env } = {}) {
  const entry = entryPoint(env);
  const child = entry
    ? spawn(process.execPath, [entry, ...args], { program: 'pnpm', cwd, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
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
