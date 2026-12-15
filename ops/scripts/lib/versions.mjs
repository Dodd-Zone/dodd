// Side-by-side release folders ("the versions layout", docs/shipping.md, "Updating
// without closing sessions"). Each release of the core and of each pack is installed
// once, in its own folder, and never changed or moved after that:
//
//   <org>/dodd-core          -> junction to versions/dodd-core@0.26.0   (the path everything names)
//   <org>/packages/dodd-acme   -> junction to versions/dodd-acme@0.8.0
//   <org>/versions/
//     state.json             each repo: its link, its store, current and previous version
//     dodd-core.git/          bare clone: every core version is a detached worktree of it
//     dodd-core@0.25.0/       the previous release, kept while anything may still run from it
//     dodd-core@0.26.0/       the current release
//     dodd-core@0.24.0-legacy the single checkout from before the layout (kept for `undo`)
//     leases/<pid>.json       a running Dodd MCP server's version folder (written by services/mcp)
//
// An update installs the new release into a new folder while everything keeps running,
// then moves the junctions. A process that already runs keeps its own folder: Node
// resolved its files to the real path when it loaded them. New processes (new Claude
// sessions, the restarted dashboard, every hook call) get the new release.
//
// Why folders are never moved: pnpm links node_modules with absolute junctions to the
// folder's own path. Why the version folders sit directly under <org>/versions: a pack's
// link:../../../../dodd-core/... dependency must still land on <org>/dodd-core.
// Why GC is careful: Windows refuses to delete a loaded .node file or a running .exe,
// and a recursive delete of a folder in use stops part-way after deleting its JS files.

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';

export const VERSIONS = 'versions';
const STATE = 'state.json';
const LEASES = 'leases';
const VERSION_DIR = /^(.+)@(\d+\.\d+\.\d+)(-legacy)?$/;

const win = process.platform === 'win32';
const real = (p) => {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return path.resolve(p);
  }
};
/** Same path, compared on the native real path (junctions and 8.3 short names resolved). */
export const samePath = (a, b) => !!a && !!b && real(a).toLowerCase() === real(b).toLowerCase();
const git = (args, opts = {}) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts }).trim();

/** `dodd-core@0.25.0` -> { name: 'dodd-core', version: '0.25.0', legacy: false }; null for any other name. */
export function parseVersionDir(dir) {
  const m = VERSION_DIR.exec(path.basename(dir));
  return m ? { name: m[1], version: m[2], legacy: !!m[3] } : null;
}
export const versionDirName = (name, version) => `${name}@${version}`;

/** The versions folder of an org: <org>/versions. */
export const versionsRoot = (org) => path.join(org, VERSIONS);

/** The versions root a version folder belongs to (its parent, when that holds state.json), else null. */
export function rootOf(dir) {
  const d = real(dir);
  if (!parseVersionDir(d)) return null;
  const parent = path.dirname(d);
  return fs.existsSync(path.join(parent, STATE)) ? parent : null;
}

export function readState(root) {
  try {
    return JSON.parse(fs.readFileSync(path.join(root, STATE), 'utf8'));
  } catch {
    return null;
  }
}

/** Write state.json atomically (temp file, then rename, retried while Windows holds it). */
export function writeState(root, state) {
  fs.mkdirSync(root, { recursive: true });
  const file = path.join(root, STATE);
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ ...state, schema: 1, updated: new Date().toISOString() }, null, 2) + '\n');
  for (let i = 0; ; i++) {
    try {
      fs.renameSync(tmp, file);
      return;
    } catch (e) {
      if (!['EPERM', 'EBUSY', 'EACCES'].includes(e.code) || i >= 8) {
        fs.rmSync(tmp, { force: true });
        throw e;
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25 * (i + 1));
    }
  }
}

/**
 * For a checkout path (a version folder, a junction, or a plain checkout): which repo of
 * the versions layout it is. Returns { root, name, version, link, dir, legacy } or null
 * when it is not part of one (a single checkout, a dev clone, a worktree).
 */
export function versionInfo(p) {
  const dir = real(p);
  const root = rootOf(dir);
  if (!root) return null;
  const v = parseVersionDir(dir);
  const repo = readState(root)?.repos?.[v.name];
  if (!repo) return null;
  return { root, name: v.name, version: v.version, legacy: v.legacy, link: repo.link, dir };
}

/** The path the rest of Dodd names for a checkout: the junction for a version folder, else the folder itself. */
export function installPath(p) {
  return versionInfo(p)?.link ?? path.resolve(p);
}

/** The repo name of a checkout: `dodd-acme` for versions/dodd-acme@0.7.0, else the folder name. */
export const repoName = (p) => parseVersionDir(real(p))?.name ?? path.basename(path.resolve(p));

export function isJunction(p) {
  try {
    return fs.lstatSync(p).isSymbolicLink();
  } catch {
    return false;
  }
}

/**
 * Point `link` at `target`. On Windows a directory junction cannot be swapped
 * atomically (renaming over it is EPERM), so it is unlink + create: about 2 ms in which
 * the link does not exist. Elsewhere a new symlink is renamed over the old one (atomic).
 */
export function flipLink(link, target) {
  if (fs.existsSync(link) && !isJunction(link)) throw new Error(`${link} is a real folder, not a junction: refusing to replace it`);
  if (!win) {
    const tmp = `${link}.flip-${process.pid}`;
    fs.rmSync(tmp, { force: true });
    fs.symlinkSync(target, tmp, 'dir');
    fs.renameSync(tmp, link);
    return;
  }
  if (isJunction(link)) fs.unlinkSync(link);
  fs.symlinkSync(target, link, 'junction');
}

/** The folder a link points at now (native real path), or null. */
export function linkTarget(link) {
  try {
    return fs.realpathSync.native(link);
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------ leases

/**
 * Record that this process runs from a version folder (the Dodd MCP server does, at start).
 * GC keeps a version folder while a live process has a lease on it. Returns a remover.
 */
export function writeLease(codeRoot, { kind = 'process', pid = process.pid } = {}) {
  const root = rootOf(codeRoot);
  if (!root) return () => {};
  const dir = path.join(root, LEASES);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${pid}.json`);
  fs.writeFileSync(file, JSON.stringify({ pid, kind, dir: real(codeRoot), startedAt: new Date().toISOString() }) + '\n');
  return () => fs.rmSync(file, { force: true });
}

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
};

/** Leases of live processes: [{ pid, kind, dir }]; by default, dead leases are removed. */
export function liveLeases(root, { isAlive = alive, pruneDead = true } = {}) {
  const dir = path.join(root, LEASES);
  const out = [];
  for (const f of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
    const file = path.join(dir, f);
    let l;
    try {
      l = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      continue;
    }
    if (isAlive(l.pid)) out.push(l);
    else if (pruneDead) fs.rmSync(file, { force: true });
  }
  return out;
}

// ------------------------------------------------------------------ install and remove

/**
 * Create versions/<name>@<version> as a detached worktree of the repo's bare store at
 * v<version>, then run `install(dir)` (pnpm install, ensure-native). Returns the folder.
 * A folder that already exists from an earlier, finished prepare is reused; one left by a
 * failed prepare (no .dodd-prepared marker) is removed and made again.
 */
export function prepareVersion(root, repo, version, { install = () => {}, log = () => {}, revision } = {}) {
  const dir = path.join(root, versionDirName(repo.name, version));
  const marker = path.join(dir, 'node_modules', '.dodd-prepared');
  if (fs.existsSync(dir) && fs.existsSync(marker)) {
    if (revision && git(['rev-parse', '--verify', 'HEAD'], { cwd: dir }) !== revision) {
      throw new Error(`prepared release for ${repo.name} differs from the planned revision`);
    }
    log(`${path.basename(dir)}: already prepared`);
    return dir;
  }
  if (fs.existsSync(dir)) removeVersionDir(repo.store, dir);
  git(['--git-dir', repo.store, 'worktree', 'add', '--detach', dir, revision ?? `v${version}`]);
  log(`${path.basename(dir)}: checked out v${version}`);
  install(dir);
  fs.mkdirSync(path.dirname(marker), { recursive: true });
  fs.writeFileSync(marker, new Date().toISOString() + '\n');
  return dir;
}

/** Native files a running process keeps locked: a probe for "in use" before deleting. */
function lockedFiles(dir) {
  const out = [];
  const walk = (d, depth) => {
    if (depth > 12) return;
    let entries;
    try {
      entries = fs.readdirSync(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const p = path.join(d, e.name);
      if (e.isSymbolicLink()) continue; // never follow pnpm's junctions out of the folder
      if (e.isDirectory()) walk(p, depth + 1);
      else if (/\.(node|exe|dll)$/i.test(e.name)) out.push(p);
    }
  };
  walk(dir, 0);
  return out;
}

/**
 * Remove a version folder, only when nothing uses it. Returns { removed, why }.
 * Order: rename the folder aside (fails with EBUSY when a process has its cwd inside),
 * then delete its native files (fail with EPERM while loaded or running); on any
 * failure it is renamed back untouched. Only then is the rest deleted and the worktree pruned.
 */
export function removeVersionDir(store, dir) {
  if (!fs.existsSync(dir)) return { removed: true, why: 'already gone' };
  const aside = path.join(path.dirname(dir), `.gc-${path.basename(dir)}-${process.pid}`);
  try {
    fs.renameSync(dir, aside);
  } catch (e) {
    return { removed: false, why: `in use (${e.code}: a process has its working folder in it)` };
  }
  for (const f of lockedFiles(aside)) {
    try {
      fs.unlinkSync(f);
    } catch (e) {
      // A loaded native file: put everything that is left back where it was.
      fs.renameSync(aside, dir);
      return { removed: false, why: `in use (${path.relative(aside, f)} is loaded by a running process)` };
    }
  }
  rmTree(aside);
  if (store && fs.existsSync(store)) {
    try {
      git(['--git-dir', store, 'worktree', 'prune']);
    } catch {
      /* the store's bookkeeping only */
    }
  }
  return { removed: true, why: 'removed' };
}

/** Delete a tree without following junctions out of it (pnpm's node_modules links point into it, or into the store). */
function rmTree(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isSymbolicLink()) {
      if (win) fs.rmdirSync(p);
      else fs.unlinkSync(p);
    } else if (e.isDirectory()) rmTree(p);
    else fs.rmSync(p, { force: true });
  }
  fs.rmdirSync(dir);
}

// ------------------------------------------------------------------ the plan for GC

/**
 * Which version folders GC may remove: everything but each repo's current and previous
 * version, the legacy folder (kept for `undo` until removed on purpose), and any folder
 * a live lease names, and any folder in `named` ([{ dir, why }]: the update transaction's saved
 * selections). Returns { keep: [{dir, why}], remove: [{dir, store}] }.
 */
export function gcPlan(root, { includeLegacy = false, isAlive, named = [] } = {}) {
  const state = readState(root);
  const leased = new Set(liveLeases(root, isAlive ? { isAlive } : {}).map((l) => real(l.dir).toLowerCase()));
  const keep = [];
  const remove = [];
  for (const e of fs.existsSync(root) ? fs.readdirSync(root, { withFileTypes: true }) : []) {
    if (!e.isDirectory()) continue;
    const v = parseVersionDir(e.name);
    if (!v) continue;
    const repo = state?.repos?.[v.name];
    const dir = path.join(root, e.name);
    const why = named.find((n) => real(n.dir).toLowerCase() === real(dir).toLowerCase())?.why
      ?? (!repo
      ? 'not in state.json'
      : v.legacy && !includeLegacy
        ? 'the single checkout from before the layout (undo needs it; gc --include-legacy removes it)'
        : !v.legacy && v.version === repo.current
          ? 'current'
          : !v.legacy && v.version === repo.previous
            ? 'previous (rollback)'
            : leased.has(real(dir).toLowerCase())
              ? 'a running process uses it (lease)'
              : null);
    if (why) keep.push({ dir, why });
    else remove.push({ dir, store: repo?.store });
  }
  return { keep, remove };
}

// ------------------------------------------------------------------ smoke test

/**
 * Start the Dodd MCP server of a core folder against the workspace and check that it
 * answers initialize and tools/list. Returns { ok, tools, error }. Read-only.
 */
export function smokeMcp(coreDir, ws, { timeoutMs = 90000 } = {}) {
  const entry = path.join(coreDir, 'services', 'mcp', 'bin', 'dodd-mcp.mjs');
  if (!fs.existsSync(entry)) return { ok: false, error: `no ${entry}` };
  const input = [
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'dodd-versions-smoke', version: '1' } } },
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
  ].map((m) => JSON.stringify(m)).join('\n') + '\n';
  // stdin stays open until the answers are in: a small wrapper feeds it and waits.
  // It finishes, and clears its timer, at the first of: a complete tools/list answer
  // line (one answer can arrive over several pipe reads: the real one is ~54 KB), the
  // server exiting (a crash fails at once instead of after the timeout), or the timeout.
  const wrapper = [
    "const { spawn } = require('node:child_process');",
    `const p = spawn(process.execPath, [${JSON.stringify(entry)}], { stdio: ['pipe', 'pipe', 'ignore'], env: { ...process.env, DODD_HOME: ${JSON.stringify(ws)}, DODD_VERSIONS_SMOKE: '1' } });`,
    "p.stdin.on('error', () => {});",
    "let out = ''; let done = false;",
    `const timer = setTimeout(() => finish(3), ${timeoutMs});`,
    "const finish = (code) => { if (done) return; done = true; clearTimeout(timer); p.kill(); process.stdout.write(out, () => process.exit(code)); };",
    "const answered = () => out.includes('\"id\":2') && out.split('\\n').slice(0, -1).some((l) => { try { return JSON.parse(l).id === 2; } catch { return false; } });",
    "p.stdout.on('data', (d) => { out += d; if (answered()) finish(0); });",
    "p.on('close', () => finish(4));",
    "p.on('error', () => finish(5));",
    `p.stdin.write(${JSON.stringify(input)});`,
  ].join('\n');
  const r = spawnSync(process.execPath, ['-e', wrapper], { encoding: 'utf8', timeout: timeoutMs + 5000, windowsHide: true });
  const lines = (r.stdout || '').split('\n').filter((l) => l.trim().startsWith('{'));
  let tools = null;
  let init = null;
  for (const l of lines) {
    try {
      const m = JSON.parse(l);
      if (m.id === 1) init = m;
      if (m.id === 2) tools = m.result?.tools?.length ?? null;
    } catch {
      /* partial line */
    }
  }
  if (!init?.result) return { ok: false, error: `no initialize answer${init?.error ? `: ${init.error.message}` : ''}` };
  if (!tools) return { ok: false, error: 'no tools/list answer' };
  return { ok: true, tools };
}
