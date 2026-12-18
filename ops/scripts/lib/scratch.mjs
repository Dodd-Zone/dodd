// One scratch root for throwaway work: <os temp>/dodd-scratch/<run-id>-<label>.
//
// Rehearsals, review checkouts and screenshot profiles used to land in the temp
// folder under names of their own and stay there. A run now asks for a folder here:
// it is removed when the run ends (normal exit, SIGINT/SIGTERM/SIGHUP/SIGBREAK, an
// uncaught error) unless the caller keeps it, and ops/scripts/scratch-sweep.mjs
// removes what a hard kill left behind (SIGKILL, power loss, Task Manager "End task").
//
//   import { createScratch } from './lib/scratch.mjs';
//   const s = createScratch('review');          // s.dir, s.keep(until?), s.remove()
//
// Each folder holds an owner marker (.dodd-scratch-owner.json): the process that made
// it, its parent, the harness thread id if one is set, when, and until when to keep it.
// The sweeper decides from that file alone. Plain Node, no dependencies: hooks and
// release scripts import it. Shell users: ops/scripts/scratch.mjs new/rm.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';

export const SCRATCH_DIRNAME = 'dodd-scratch';
export const MARKER_FILE = '.dodd-scratch-owner.json';
const RETRY_CODES = new Set(['EBUSY', 'EPERM', 'EACCES', 'ENOTEMPTY', 'EMFILE', 'ENFILE']);
const win = process.platform === 'win32';

/**
 * The scratch root of this account: `<os.tmpdir()>/dodd-scratch`, always absolute. A relative
 * TMPDIR/TEMP would otherwise put it under whatever the working folder is at the time.
 */
export function scratchRoot(tmp = os.tmpdir()) {
  return path.join(path.resolve(tmp), SCRATCH_DIRNAME);
}

/** The platform an owner pid belongs to. A Windows pid and a WSL pid share no namespace. */
export function ownerPlatform() {
  return { platform: process.platform, wsl: process.env.WSL_DISTRO_NAME || null };
}

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** `\\?\` form of a long absolute Windows path (260-character limit); other paths unchanged. */
export function longPath(p) {
  if (!win) return p;
  const abs = path.resolve(p);
  if (abs.startsWith('\\\\?\\') || abs.length < 240) return abs;
  return abs.startsWith('\\\\') ? `\\\\?\\UNC\\${abs.slice(2)}` : `\\\\?\\${abs}`;
}

/**
 * Run `fn`, retrying a file another process holds for a moment (a scanner, an indexer, a dying child).
 * `guard` runs before every attempt and before the chmod: a retry takes up to ~2 s, long enough for the
 * parent folder to be swapped for a link, so the parent is verified again each time (it throws to stop).
 */
function retry(fn, p, { tries = 8, delayMs = 60, guard } = {}) {
  for (let i = 0; ; i++) {
    guard?.();
    try {
      return fn();
    } catch (e) {
      if (e.code === 'ENOENT') return undefined;
      if (i >= tries - 1 || !RETRY_CODES.has(e.code)) throw e;
      // A read-only file (git objects on Windows) refuses unlink with EPERM until it is writable.
      if (e.code === 'EPERM' || e.code === 'EACCES') { guard?.(); try { fs.chmodSync(p, 0o666); } catch { /* retry anyway */ } }
      sleepSync(delayMs * (i + 1));
    }
  }
}

function unlinkLink(p, guard) {
  // A directory symlink or junction on Windows is a directory entry that rmdir removes and
  // unlink may refuse; either way only the link goes, never what it points at.
  try { retry(() => fs.unlinkSync(p), p, { guard }); } catch (e) {
    if (e.code === 'EISDIR' || e.code === 'EPERM' || e.code === 'ENOTDIR') retry(() => fs.rmdirSync(p), p, { guard });
    else throw e;
  }
}

/** A path as realpath reports it, comparable: no \\?\ prefix, folded on Windows. */
const normReal = (p) => {
  const s = p.startsWith('\\\\?\\UNC\\') ? `\\\\${p.slice(8)}` : p.startsWith('\\\\?\\') ? p.slice(4) : p;
  return win ? s.toLowerCase() : s;
};

const changed = (p) => new Error(`${p} changed while it was being removed (replaced by a link?): left alone`);

/** The folder we meant, still: not swapped for a link (junction, symlink) or moved elsewhere. */
function verifyDir(p, expectedReal) {
  const st = fs.lstatSync(p);
  if (st.isSymbolicLink() || !st.isDirectory()) throw changed(p);
  if (normReal(fs.realpathSync.native(p)) !== normReal(expectedReal)) throw changed(p);
}

function removeDir(p, expectedReal, opts) {
  opts.beforeList?.(p);
  const names = fs.readdirSync(p);
  // Checked after the listing, so a link that was listed is never emptied, and again before every entry
  // and before the rmdir: a junction swapped in half way through is noticed before the next unlink.
  // (A swap between a check and the unlink right after it cannot be ruled out without openat.)
  verifyDir(p, expectedReal);
  const here = () => verifyDir(p, expectedReal); // what every retried removal inside this folder checks first
  for (const name of names) {
    const entry = path.join(p, name);
    opts.beforeEntry?.(entry);
    verifyDir(p, expectedReal);
    removeEntry(entry, path.join(expectedReal, name), opts, here);
  }
  verifyDir(p, expectedReal);
  retry(() => fs.rmdirSync(p), p, { guard: here });
}

function removeEntry(p, expectedReal, opts, guard) {
  let st;
  try { st = fs.lstatSync(p); } catch (e) { if (e.code === 'ENOENT') return; throw e; }
  if (st.isSymbolicLink()) unlinkLink(p, guard);
  else if (!st.isDirectory()) retry(() => fs.unlinkSync(p), p, { guard });
  else removeDir(p, expectedReal, opts);
}

/**
 * Remove a file or folder tree. Never follows a symlink or junction: a link is removed as a link and
 * its target stays; a folder that turns into a link while it is being removed is left alone with an
 * error (each folder is checked, by lstat and real path, after it is listed and before anything in
 * it goes, and again before each entry and before the folder itself). Retries EBUSY/EPERM, clears read-only files and uses the long-path form on Windows. A
 * missing path is not an error. `opts.beforeList(folder)` and `opts.beforeEntry(path)` run before a folder is listed and before each of its entries is removed (test hooks).
 */
export function removeTree(target, opts = {}) {
  const p = longPath(target);
  let st;
  try { st = fs.lstatSync(p); } catch (e) { if (e.code === 'ENOENT') return; throw e; }
  if (st.isSymbolicLink()) { unlinkLink(p); return; }
  if (!st.isDirectory()) { retry(() => fs.unlinkSync(p), p); return; }
  removeDir(p, fs.realpathSync.native(p), opts);
}

/**
 * When an entry last changed: the newest of mtime, ctime and birthtime. A copy that keeps old modification
 * times (cp -a, tar, robocopy, git checkout of an old tree) is new by its ctime and birthtime.
 */
export const newestChange = (st) => Math.max(st.mtimeMs, st.ctimeMs, st.birthtimeMs || 0);

/** Bytes, files and the newest change of a tree, from lstat (links count as themselves and are never entered). */
export function treeSize(target, newest = newestChange) {
  let bytes = 0;
  let files = 0;
  let newestMs = 0;
  const walk = (p) => {
    let st;
    try { st = fs.lstatSync(p); } catch { return; }
    const n = newest(st);
    if (n > newestMs) newestMs = n;
    if (st.isSymbolicLink() || !st.isDirectory()) { bytes += st.size; files++; return; }
    let names = [];
    try { names = fs.readdirSync(p); } catch { return; }
    for (const n of names) walk(path.join(p, n));
  };
  walk(longPath(target));
  return { bytes, files, newestMs };
}

/** Is a process with this pid running? (EPERM means it exists but is another user's.) */
export function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  if (pid === process.pid) return true;
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

const isIso = (v) => typeof v === 'string' && /^\d{4}-\d\d-\d\dT/.test(v) && Number.isFinite(Date.parse(v));

/**
 * Is this a marker we can act on? A positive integer pid, an ISO creation time, an ISO or null
 * keep_until and a platform. Anything else (a half-written file, another tool's JSON, a string pid)
 * means the owner is unknown, which the sweeper treats as "do not delete soon".
 */
export function validMarker(m) {
  return !!m && typeof m === 'object' && !Array.isArray(m) && Number.isInteger(m.pid) && m.pid > 0 && isIso(m.created)
    && (m.keep_until == null || isIso(m.keep_until)) && typeof m.platform === 'string' && m.platform !== '' && (m.wsl == null || typeof m.wsl === 'string');
}

/** The owner marker of a scratch folder, or null when it has none, cannot be read or is not valid. */
export function readMarker(dir) {
  try {
    const m = JSON.parse(fs.readFileSync(path.join(dir, MARKER_FILE), 'utf8'));
    return validMarker(m) ? m : null;
  } catch { return null; }
}

function writeMarker(dir, marker) {
  const file = path.join(dir, MARKER_FILE);
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(marker, null, 2)}\n`);
  fs.renameSync(tmp, file);
}

/**
 * The scratch root, created if needed, and checked: a real folder (not a link) that this
 * account owns. On a shared /tmp someone else may have made `dodd-scratch` first, as a
 * symlink or with open permissions; a root that is not ours is refused.
 */
export function ensureRoot(root = scratchRoot()) {
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  const st = fs.lstatSync(root);
  if (st.isSymbolicLink() || !st.isDirectory()) throw new Error(`scratch root ${root} is not a plain folder`);
  if (typeof process.getuid === 'function' && st.uid !== process.getuid()) throw new Error(`scratch root ${root} belongs to another user`);
  return root;
}

const toIso = (v) => {
  if (v == null || v === '') return null;
  const t = v instanceof Date ? v.getTime() : typeof v === 'number' ? v : Date.parse(v);
  if (!Number.isFinite(t)) throw new Error(`keepUntil is not a date: ${v}`);
  return new Date(t).toISOString();
};

const safeLabel = (label) => String(label ?? '').replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^[._-]+/, '').slice(0, 40) || 'scratch';

// ------------------------------------------------------------------ cleanup on exit

const active = new Set();
let installed = false;

function removeAll() {
  for (const h of [...active]) {
    try { h.remove(); } catch (e) { console.error(`dodd-scratch: could not remove ${h.dir}: ${e.message} (scratch-sweep removes it later)`); }
  }
}

function install() {
  if (installed) return;
  installed = true;
  // 'exit' also runs after process.exit() and after an uncaught error or unhandled rejection.
  process.on('exit', removeAll);
  // A signal handler replaces the default action (end the process), so ours is installed only for a
  // signal nobody else handles, and ends the process itself. A host that handles the signal (to
  // finish a request, flush a log) keeps running: its folder goes at 'exit', never while it still works.
  const signals = ['SIGINT', 'SIGTERM', 'SIGHUP', ...(win ? ['SIGBREAK'] : [])];
  for (const sig of signals) {
    if (process.listenerCount(sig) > 0) continue;
    process.on(sig, () => {
      if (process.listenerCount(sig) > 1) return; // a handler added after ours decides
      removeAll();
      process.exit(128 + (os.constants.signals[sig] ?? 0));
    });
  }
}

/**
 * Make `<root>/<run-id>-<label>` with an owner marker and remove it when this process ends,
 * unless it is kept.
 *
 * @param {string} label  what the folder is for (letters, digits, `.`, `_`, `-`; max 40)
 * @param {object} [o]
 * @param {boolean} [o.keep]            do not remove it at exit; the sweeper removes it later
 * @param {Date|number|string} [o.keepUntil]  the sweeper leaves it alone until then (implies keep)
 * @param {string} [o.root]             default: `<os.tmpdir()>/dodd-scratch`
 * @param {number} [o.ownerPid]         the process whose life the folder belongs to (default: this one)
 * @param {(dir: string) => void} [o.beforeRemove]  runs first when the folder is removed on any path
 * @returns {{dir: string, id: string, keep: (until?: Date|number|string) => void, remove: () => void}}
 */
export function createScratch(label, { keep = false, keepUntil = null, root = scratchRoot(), ownerPid = process.pid, beforeRemove = null } = {}) {
  ensureRoot(root);
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  const id = `${stamp}-${process.pid}-${randomBytes(2).toString('hex')}`;
  const dir = path.join(root, `${id}-${safeLabel(label)}`);
  fs.mkdirSync(dir, { mode: 0o700 });
  const marker = {
    schema: 1,
    id,
    label: safeLabel(label),
    pid: ownerPid,
    ppid: process.ppid,
    thread: process.env.T3CODE_THREAD_ID || null,
    ...ownerPlatform(),
    created: new Date().toISOString(),
    keep_until: toIso(keepUntil),
  };
  writeMarker(dir, marker);
  let removed = false;
  const handle = {
    dir,
    id,
    /** Stop the exit cleanup; optionally protect it from the sweeper until `until`. */
    keep(until) {
      active.delete(handle);
      if (until !== undefined) { marker.keep_until = toIso(until); writeMarker(dir, marker); }
    },
    /** Remove it now (also what the exit handlers call). A kept folder is only left alone at exit. */
    remove() {
      if (removed) return;
      removed = true;
      active.delete(handle);
      try { beforeRemove?.(dir); } catch (e) { console.error(`dodd-scratch: ${e.message}`); }
      removeTree(dir);
    },
  };
  if (!(keep || marker.keep_until != null)) { active.add(handle); install(); }
  return handle;
}
