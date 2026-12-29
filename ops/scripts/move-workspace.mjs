#!/usr/bin/env node
// Move folders (a workspace, the core, a pack) to new paths and carry along every
// record that names them, so past Claude Code, Claude desktop app and Codex
// sessions keep working under the new folder.
//
//   node ops/scripts/move-workspace.mjs --move <from>=<to> [--move ...] [--junction <old path>] [--apply [--install]]
//   node ops/scripts/move-workspace.mjs --rollback <backup folder>/manifest.json
//
// Without --apply it only prints what it would change. With --apply it refuses to
// start while Claude Code, the desktop app, Codex or the dashboard is running
// (they rewrite these files while they run), backs up every file before changing
// it, and writes <backup>/manifest.json, which --rollback replays in reverse.
// --install then runs pnpm install (and ensure-native in the core) in every moved
// checkout, because pnpm's links in node_modules name the old folder.
//
// Moves may chain: one may move into the path another moves away from
// (Lab\dodd -> Lab\dodd_org\dodd with Lab\dodd_org\dodd -> Lab\dodd_org\dodd-core),
// and missing parent folders of a new path are made.
//
// What it updates (paths in every stored form, see lib/path-rewrite.mjs):
//   1. the folders themselves (children of a moved parent first, a folder before
//      the one that moves into its old path), then git's linked worktrees of a
//      moved repository (git worktree repair)
//   2. Claude Code: the project folder under ~/.claude/projects (transcripts and
//      memory) is renamed, and the "cwd" field of each transcript rewritten
//      (message text is left as written); the session overview (~/.claude/jobs);
//      ~/.claude.json (trust, approvals, MCP
//      registration), settings files, plugin records, prompt history
//   3. the Claude desktop app, wherever it keeps its data (%LOCALAPPDATA%\Claude-Data\*
//      or %APPDATA%\Claude): Code session records, worktree list, config, and the
//      shadow-git links under git-shadow\
//   4. Codex: the working folder on every line of each session file (keeping each
//      line's length, because thread_history_*.sqlite indexes the files by byte
//      offset), its thread index (state_*.sqlite), the folders and changed-file paths
//      in its thread history, trusted projects in config.toml
//   5. files in the moved folders that name paths: CLAUDE.md, *.bat, .claude/*.json,
//      the workspace config, content.yaml, package.json and pnpm-lock.yaml. Their
//      relative references (..\dodd_org\dodd, link:../../dodd/...) are worked out
//      again from where each file is now, to wherever the target is now.
//   6. a Dodd workspace's run history (log paths in run-state.db)
//   7. desktop shortcuts
//   8. optional junctions at old paths (--junction), so anything missed still opens
//
// Options: --home <dir> reads the user stores under <dir> instead of the user
// profile (for tests); --backup <dir> picks the backup folder; --allow-running
// skips the running-process check (tests only); --already-moved updates only the
// records of folders that are already at their new paths.
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from '../../packages/core-lib/src/child-process.mjs';
import { windowsPowerShell } from '../../packages/core-lib/src/program-paths.mjs';

import { fileURLToPath } from 'node:url';
import { claudeKey, makeRewriter, normalizeWinPath, rewriteJson, rewriteRelative } from './lib/path-rewrite.mjs';
import { GIT_MAX_BUFFER, gitFailure } from './lib/git-status.mjs';
import { runPnpm } from './lib/pnpm.mjs';
import { coreDist } from '../../packages/core-lib/src/core-dist.mjs';
import { openSqlite } from './lib/sqlite.mjs';
import { isVolumeFolder, isVolumeRoot } from '../../packages/core-lib/src/volume-folders.mjs';

const CORE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const argv = process.argv.slice(2);
const flag = (n) => argv.includes(n);
const opt = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };
const opts = (n) => argv.flatMap((a, i) => (a === n ? [argv[i + 1]] : []));
const fail = (msg) => { console.error(`move-workspace: ${msg}`); process.exit(2); };

const APPLY = flag('--apply');
const HOME = opt('--home') ? path.resolve(opt('--home')) : os.homedir();
const LOCALAPPDATA = opt('--home') ? path.join(HOME, 'AppData', 'Local') : process.env.LOCALAPPDATA || path.join(HOME, 'AppData', 'Local');
const APPDATA = opt('--home') ? path.join(HOME, 'AppData', 'Roaming') : process.env.APPDATA || path.join(HOME, 'AppData', 'Roaming');

// ------------------------------------------------------------------ helpers

const exists = (p) => fs.existsSync(p);
const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
const lower = (p) => normalizeWinPath(p).toLowerCase();
const under = (p, root) => { const a = lower(p); const b = lower(root); return a === b || a.startsWith(b + '\\'); };

function walk(dir, test, out = [], strict = false) {
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (err) { if (strict) throw err; return out; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, test, out, strict);
    else if (test(p)) out.push(p);
  }
  return out;
}

function writeAtomic(p, text) {
  const tmp = `${p}.move-tmp-${process.pid}`;
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, p);
}

// This script may be moving its own core. SQLite goes through node:sqlite
// (lib/sqlite.mjs), because the core's node_modules links break when its folder
// moves; the better-sqlite3 fallback for an older Node uses wherever the core is now.
const coreNow = () => (exists(CORE) ? CORE : finalOf(CORE));

// ------------------------------------------------------------------ backups

let backupDir = null;
const manifest = { version: 1, createdAt: new Date().toISOString(), renames: [], files: [], junctions: [], dirs: [] };
const backedUp = new Set();

function saveManifest() {
  if (backupDir) fs.writeFileSync(path.join(backupDir, 'manifest.json'), JSON.stringify(manifest, null, 2));
}
function backup(p) {
  if (!APPLY || backedUp.has(lower(p))) return;
  backedUp.add(lower(p));
  const dest = path.join(backupDir, 'files', `${String(manifest.files.length).padStart(5, '0')}-${path.basename(p)}`);
  fs.copyFileSync(p, dest);
  // Before the record is changed: a copy that is not whole would be worth nothing later.
  const { size } = fs.statSync(dest);
  if (size !== fs.statSync(p).size) throw new Error(`the backup of ${p} is not whole; it was not changed`);
  manifest.files.push({ path: p, backup: dest, size, hash: hashOf(dest) });
  saveManifest();
}
function rename(src, dst) {
  fs.renameSync(src, dst);
  manifest.renames.push({ src, dst });
  saveManifest();
}
// A new path's missing parents (Lab\dodd_org\packages for ...\packages\dodd-acme).
// Each one made is recorded, so a rollback removes it again.
function makeParents(dst) {
  const made = [];
  for (let d = path.dirname(dst); !exists(d) && path.dirname(d) !== d; d = path.dirname(d)) made.unshift(d);
  for (const d of made) { fs.mkdirSync(d); manifest.dirs.push(d); }
  if (made.length) saveManifest();
}
/** 'missing', 'link' (a junction or symbolic link) or 'real' (a folder or file of its own). */
function placeKind(p) {
  const st = fs.lstatSync(p, { throwIfNoEntry: false });
  if (!st) return 'missing';
  return st.isSymbolicLink() ? 'link' : 'real';
}
const removeDirs = (dirs) => { for (const d of [...dirs].reverse()) try { fs.rmdirSync(d); } catch { /* not empty: keep it */ } };

// ------------------------------------------------------------------ rollback

/** The hash of a file, read in pieces: a history database can be larger than memory takes in one. */
function hashOf(p) {
  const hash = createHash('sha256');
  const piece = Buffer.alloc(1 << 20);
  const fd = fs.openSync(p, 'r');
  try { for (let n; (n = fs.readSync(fd, piece, 0, piece.length, null)) > 0;) hash.update(piece.subarray(0, n)); }
  finally { fs.closeSync(fd); }
  return hash.digest('hex');
}

/** For a record written before sizes and hashes were: whether a backup can still be what its name says. */
function looksWhole(backupFile, target) {
  const size = fs.statSync(backupFile).size;
  if (!size) return /-(wal|shm|journal)$/i.test(target) || !(fs.statSync(target, { throwIfNoEntry: false })?.size > 0);
  // Some JSON files hold comments: the backup is in doubt only where the file of today can be parsed and it cannot.
  const parses = (p) => { try { JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, '')); return true; } catch { return false; } };
  if (/\.json$/i.test(target) && size < 1 << 27 && !parses(backupFile) && parses(target)) return false;
  if (/\.(sqlite|db)$/i.test(target)) {
    const head = Buffer.alloc(16);
    const fd = fs.openSync(backupFile, 'r');
    try { fs.readSync(fd, head, 0, 16, 0); } finally { fs.closeSync(fd); }
    return head.toString('latin1') === 'SQLite format 3\0';
  }
  return true;
}

/** A folder that is missing is made before something goes back into it: the nearest one above it has to allow that. */
function folderFor(p) {
  let dir = path.dirname(p);
  while (!fs.lstatSync(dir, { throwIfNoEntry: false }) && path.dirname(dir) !== dir) dir = path.dirname(dir);
  if (!fs.statSync(dir).isDirectory()) throw new Error(`${dir} is no folder`);
  fs.accessSync(dir, fs.constants.W_OK);
}

/**
 * One look over everything before anything changes. A database is one thing with the files beside it, so the
 * records are grouped by it. Each group: { members: [{ at, backup, now, want, after }] }; `problems` names what stops.
 */
function lookAt(files, nowAt) {
  const problems = [];
  const groups = new Map();
  const groupOf = (at) => {
    const main = at.replace(/(\.(sqlite|db))-(wal|shm|journal)$/i, '$1');
    if (!groups.has(lower(main))) groups.set(lower(main), { main, members: new Map() });
    return groups.get(lower(main));
  };
  const hashNow = (at) => {
    const st = fs.lstatSync(at, { throwIfNoEntry: false });
    if (!st) { folderFor(at); return null; }
    if (!st.isFile()) throw new Error(st.isSymbolicLink() ? 'a link stands where the file was' : 'something that is no file stands there');
    const hash = hashOf(at);
    fs.closeSync(fs.openSync(at, 'r+')); // also not held by a program that shares it for reading only
    fs.accessSync(path.dirname(at), fs.constants.W_OK);
    return hash;
  };
  for (const f of files) {
    const at = nowAt(f.path);
    let want;
    try {
      if (!fs.lstatSync(f.backup).isFile()) throw new Error('it is no file');
      want = hashOf(f.backup);
      if (f.hash ? want !== f.hash || fs.statSync(f.backup).size !== f.size : !looksWhole(f.backup, at)) throw new Error('it is not whole');
    } catch (e) { problems.push(`${at}: its backup ${f.backup} cannot be used (${e.code || e.message})`); continue; }
    try {
      groupOf(at).members.set(lower(at), { at, backup: f.backup, want, after: f.after, now: hashNow(at) });
    } catch (e) { problems.push(`${at}: ${e.code || e.message}`); }
  }
  for (const g of groups.values()) {
    if (!/\.(sqlite|db)$/i.test(g.main)) continue;
    for (const at of ['', '-wal', '-shm', '-journal'].map((s) => g.main + s)) {
      try { if (!g.members.has(lower(at)) && exists(at)) g.members.set(lower(at), { at, backup: null, want: null, now: hashNow(at) }); }
      catch (e) { problems.push(`${at}: ${e.code || e.message}`); }
    }
  }
  return { problems, groups: [...groups.values()].map((g) => ({ main: g.main, members: [...g.members.values()] })) };
}

if (opt('--rollback')) {
  let mf;
  try { mf = JSON.parse(fs.readFileSync(opt('--rollback'), 'utf8')); }
  catch (e) { fail(`nothing changed: the record ${opt('--rollback')} cannot be read (${e.code || e.message}).`); }
  // What still goes wrong on the way ends as a sentence; everything before the first change was looked at.
  process.on('uncaughtException', (e) => fail(`the rollback stopped (${e.code || 'error'}): ${e.message}\nPut that right, then run the same --rollback again.`));
  if (mf.rolledBack) {
    console.log('rolled back already: 0 file(s) restored, 0 junction(s) removed, 0 rename(s) undone; nothing was changed');
    process.exit(0);
  }
  // An earlier --rollback may have stopped halfway. What it put back stays: its new path
  // is empty again or, in a chain, taken by another folder that is back.
  const back = [];
  for (const r of mf.renames) {
    if (placeKind(r.src) === 'real' && (placeKind(r.dst) === 'missing' || back.some((o) => lower(o.src) === lower(r.dst)))) back.push(r);
  }
  const isGone = (p) => `${p}: it is gone; put it there again, or make an empty one there`;
  // The undo works from the last rename to the first, so what is back is the end of the list. A rename before one
  // that is not back only looks back: another folder stands at its old place, and what it moved is gone.
  const early = back.filter((r) => mf.renames.slice(mf.renames.indexOf(r)).some((o) => !back.includes(o)));
  if (early.length) fail(`nothing changed: these cannot go back:\n${early.map((r) => `  ${isGone(r.dst)}`).join('\n')}\nThen run the same --rollback again.`);
  // Only the links this script made are removed. A real folder now at such a place holds someone's files.
  const real = mf.junctions.filter((j) => placeKind(j.path) === 'real' && !back.some((r) => lower(r.src) === lower(j.path)));
  if (real.length) fail(`nothing changed: these are no longer the links this move made:\n${real.map((j) => `  ${j.path}`).join('\n')}\nMove them somewhere else, then run --rollback again.`);
  // The renames back are looked at too: what stands at an old place now is newer, and a rename would replace it
  // or stop halfway. A place that an earlier step of the undo empties is free.
  const undo = mf.renames.filter((r) => !back.includes(r)).reverse();
  const links = new Set(mf.junctions.map((j) => lower(j.path)));
  const blocked = [];
  undo.forEach((r, i) => {
    const earlier = undo.slice(0, i);
    // Where a path is now, when an earlier step of the undo is what brings it there.
    const nowOf = (p) => earlier.reduceRight((q, o) => (under(q, o.src) ? o.dst + q.slice(o.src.length) : q), p);
    if (!earlier.some((o) => under(r.src, o.dst))) {
      const at = nowOf(r.src);
      const kind = placeKind(at);
      // A child's link was made through the parent's, and is recorded by that path.
      const ours = links.has(lower(at)) || (links.has(lower(r.src)) && placeKind(r.src) === 'link');
      if (kind === 'real' || (kind === 'link' && !ours)) blocked.push(`${at}: something stands where one goes back; move it somewhere else`);
    }
    if (placeKind(nowOf(r.dst)) === 'missing') blocked.push(isGone(nowOf(r.dst)));
    else {
      try { folderFor(nowOf(r.src)); } catch (e) { blocked.push(`${r.src}: its folder cannot be made (${e.code || e.message})`); }
    }
  });
  if (blocked.length) fail(`nothing changed: these cannot go back:\n${blocked.map((b) => `  ${b}`).join('\n')}\nThen run the same --rollback again.`);
  if (!flag('--allow-running')) {
    const busy = running();
    if (busy) fail(`nothing changed: close these first (they write the files this puts back):\n${busy}\nThen run the same --rollback again from a plain terminal.`);
  }
  // The files are named by their new paths. The ones an earlier rollback restored may have changed since.
  const files = back.length && mf.filesRestored ? [] : mf.files;
  const nowAt = (p) => back.reduceRight((q, r) => (under(q, r.dst) ? r.src + q.slice(r.dst.length) : q), p);
  const { problems, groups } = lookAt(files, nowAt);
  if (problems.length) fail(`nothing changed: these cannot be put back safely:\n${problems.map((p) => `  ${p}`).join('\n')}\nPut each right, then run the same --rollback again.`);
  // Whatever is neither the backup nor what the move wrote has changed since: it is kept beside the file, and named,
  // before anything is replaced. A database is kept, and put back, with all its files.
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const restore = groups.filter((g) => g.members.some((m) => m.now !== m.want));
  // Where a file is once the folders are back.
  const endsAt = (p) => mf.renames.filter((r) => !back.includes(r)).reduceRight((q, r) => (under(q, r.dst) ? r.src + q.slice(r.dst.length) : q), p);
  for (const g of restore) {
    if (!g.members.some((m) => m.now !== null && m.now !== m.want && m.now !== m.after)) continue;
    for (const m of g.members.filter((x) => x.now !== null)) {
      const copy = `${g.main}.changed-since-move-${stamp}${m.at.slice(g.main.length)}`;
      fs.copyFileSync(m.at, copy, fs.constants.COPYFILE_EXCL);
      console.log(`changed since the move, kept: ${endsAt(copy)}${endsAt(copy) === copy ? '' : ` (until the folders are back: ${copy})`}`);
    }
  }
  // Every backup is written beside its place first, so a full disk replaces nothing.
  const members = restore.flatMap((g) => g.members);
  const beside = (m) => `${m.at}.rollback-${process.pid}`;
  try {
    for (const m of members.filter((x) => x.backup)) {
      fs.mkdirSync(path.dirname(m.at), { recursive: true });
      fs.copyFileSync(m.backup, beside(m));
    }
    for (const m of members) {
      if (m.backup) fs.renameSync(beside(m), m.at);
      else if (m.now !== null) fs.rmSync(m.at);
    }
  } finally { for (const m of members.filter((x) => x.backup)) fs.rmSync(beside(m), { force: true }); }
  writeAtomic(opt('--rollback'), JSON.stringify({ ...mf, filesRestored: true }, null, 2));
  // unlink takes away the link, never what it points at, and refuses a real folder.
  const made = mf.junctions.filter((j) => placeKind(j.path) === 'link').reverse();
  for (const j of made) fs.unlinkSync(j.path);
  for (const r of undo) {
    fs.mkdirSync(path.dirname(r.src), { recursive: true });
    fs.renameSync(r.dst, r.src);
  }
  removeDirs(mf.dirs || []);
  writeAtomic(opt('--rollback'), JSON.stringify({ ...mf, filesRestored: true, rolledBack: true }, null, 2));
  console.log(`rolled back: ${files.length} file(s) restored, ${made.length} junction(s) removed, ${undo.length} rename(s) undone${back.length ? `; ${back.length} were already back` : ''}`);
  process.exit(0);
}

// ------------------------------------------------------------------ the moves

const moves = opts('--move').map((m) => {
  const i = m.indexOf('=');
  if (i < 0) fail(`--move needs <from>=<to>, got ${m}`);
  return { from: normalizeWinPath(m.slice(0, i)), to: normalizeWinPath(m.slice(i + 1)) };
});
if (!moves.length) fail('nothing to move: pass --move <from>=<to>');
// A release artifact ships its install: pnpm must not rewrite it, and its links name the old place.
const artifactMove = flag('--install') && moves.find((m) => [m.from, m.to].some((d) => exists(d) && coreDist(d) === 'artifact'));
if (artifactMove) fail(`${artifactMove.from} is a release artifact: --install would run pnpm in it. Install the release again at ${artifactMove.to} instead (docs/shipping.md, "Release artifacts").`);
// Windows may store a path in its long form where it was given short (C:\Users\NAME~1):
// rewrite that spelling too.
function longForm(p) {
  let a = p;
  while (!exists(a) && path.dirname(a) !== a) a = path.dirname(a);
  try { return normalizeWinPath(fs.realpathSync.native(a) + p.slice(a.length)); } catch { return p; }
}
const spellings = moves.flatMap((m) => {
  const lf = longForm(m.from);
  const lt = longForm(m.to);
  // A junction at the old path resolves to the new folder itself: not a spelling.
  if (lf.toLowerCase() === m.from.toLowerCase() || lf.toLowerCase() === lt.toLowerCase()) return [m];
  return [m, { from: lf, to: lt }];
});
const rw = makeRewriter(spellings);
const finalOf = (p) => normalizeWinPath(rw.value(normalizeWinPath(p)));

// --already-moved: the folders are at their new paths (moved earlier, by this
// script or by hand); only the records are brought up to date. Every step is
// idempotent, so records already rewritten are left as they are.
const ALREADY = flag('--already-moved');
const at = (m) => (APPLY || ALREADY ? m.to : m.from);
for (const m of moves) {
  if (ALREADY) {
    if (!isDir(m.to)) fail(`--already-moved: ${m.to} is not a folder`);
  } else {
    if (!isDir(m.from)) fail(`${m.from} is not a folder`);
    // A path another move frees first is not in the way.
    if (exists(m.to) && !moves.some((o) => o !== m && lower(o.from) === lower(m.to))) fail(`${m.to} already exists`);
  }
  if (moves.some((o) => o !== m && lower(o.from) !== lower(m.to) && under(m.to, o.from) && !under(m.from, o.from))) {
    fail(`${m.to} is inside a folder that moves too: move into its new path instead`);
  }
  if (m.from[0].toLowerCase() !== m.to[0].toLowerCase()) fail(`${m.from} and ${m.to} are on different drives`);
  if (finalOf(m.from).toLowerCase() !== m.to.toLowerCase()) fail(`${m.to} does not match where its parent's move puts it (${finalOf(m.from)})`);
}

// The link for an old path is made last, so it finds the path taken when another folder moved there.
for (const j of ALREADY ? [] : opts('--junction')) {
  const m = moves.find((o) => lower(o.to) === lower(j));
  if (m) fail(`--junction ${j}: ${m.from} moves to that path, so no link fits there. Nothing moved. Leave this --junction out.`);
}

// Children of a moved parent move first, inside the old parent, then the parent.
// A folder moving into another's old path waits until that one has moved.
const order = [...moves].sort((a, b) => b.from.split('\\').length - a.from.split('\\').length);
const pending = order.map((m) => {
  const parentMove = moves.find((p) => p !== m && under(m.from, p.from));
  return { src: m.from, dst: parentMove ? path.join(path.dirname(m.from), path.basename(m.to)) : m.to };
});
const steps = [];
while (pending.length) {
  const i = pending.findIndex((s) => !pending.some((o) => o !== s && lower(o.src) === lower(s.dst)));
  if (i < 0) fail(`these moves swap folders, which needs a third name: ${pending.map((s) => `${s.src} -> ${s.dst}`).join(', ')}`);
  steps.push(...pending.splice(i, 1));
}

// ------------------------------------------------------------------ preflight

function running() {
  const ps = [
    "$p = Get-CimInstance Win32_Process | Where-Object {",
    "  ($_.Name -in @('claude.exe','codex.exe')) -or",
    "  ($_.Name -eq 'node.exe' -and $_.CommandLine -match 'codex|next dev|next start|control-plane|start-dashboard|supervisor-roles')",
    "} | ForEach-Object { \"$($_.Name) $($_.ProcessId)\" }",
    "$l = Get-NetTCPConnection -LocalPort 38472 -State Listen -ErrorAction SilentlyContinue",
    "if ($l) { $p += \"dashboard (port 38472) $($l[0].OwningProcess)\" }",
    "$p -join \"`n\"",
  ].join('\n');
  const file = path.join(os.tmpdir(), `move-workspace-check-${process.pid}.ps1`);
  fs.writeFileSync(file, ps);
  try {
    return execFileSync(windowsPowerShell(), ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', file], { encoding: 'utf8' }).trim();
  } finally {
    fs.rmSync(file, { force: true });
  }
}

if (APPLY && !flag('--allow-running')) {
  const busy = running();
  if (busy) fail(`close these first (they rewrite the files this changes):\n${busy}\nThen run this again from a plain terminal.`);
}
// The backup must stay put while the folders move: never inside one of them (a
// backup inside a moved parent leaves with it, and the next write fails).
const insideMoved = (p) => moves.some((m) => under(p, m.from) || under(p, m.to));
if (APPLY && opt('--backup') && insideMoved(normalizeWinPath(path.resolve(opt('--backup'))))) {
  fail(`--backup ${opt('--backup')} is inside a folder this moves; pick a folder outside them (for example your Documents folder)`);
}
function defaultBackupDir() {
  let dir = path.dirname(moves[0].from);
  while (insideMoved(normalizeWinPath(dir)) && path.dirname(dir) !== dir) dir = path.dirname(dir);
  return path.join(dir, `move-backup-${manifest.createdAt.replace(/[:.]/g, '-')}`);
}

// Discover and check transcript access before even the temporary rename probes.
const projectsDir = path.join(HOME, '.claude', 'projects');
const projectDirs = [];
try {
  const root = fs.statSync(projectsDir, { throwIfNoEntry: false });
  if (root) {
    const mounted = isVolumeRoot(projectsDir);
    for (const name of fs.readdirSync(projectsDir)) {
      if (mounted && isVolumeFolder(name)) {
        console.warn(`skipped volume folder: ${name}`);
        continue;
      }
      const dir = path.join(projectsDir, name);
      if (!fs.statSync(dir).isDirectory()) continue;
      let project = moves.find(m => claudeKey(m.from) === name)?.from;
      if (!project) {
        for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.jsonl')).slice(0, 20)) {
          const head = fs.readFileSync(path.join(dir, f), 'utf8').slice(0, 200000);
          for (const m of head.matchAll(/"cwd":"((?:[^"\\]|\\.)*)"/g)) {
            const cwd = JSON.parse(`"${m[1]}"`);
            if (/^[A-Za-z]:/.test(cwd) && claudeKey(cwd) === name) { project = cwd; break; }
          }
          if (project) break;
        }
      }
      if (!project || !moves.some(m => under(project, m.from))) continue;
      const files = walk(dir, p => p.endsWith('.jsonl'), [], true);
      for (const file of files) fs.accessSync(file, fs.constants.R_OK);
      projectDirs.push({ name, newName: claudeKey(finalOf(project)), files: files.map(file => path.relative(dir, file)) });
    }
  }
} catch (err) {
  fail(`Claude transcript preflight failed (${err.code ?? 'invalid record'}): ${err.path ?? projectsDir}. Nothing moved.`);
}

// A session folder renamed onto one that already exists is merged entry by entry and
// a shared entry stays behind, so its transcripts would no longer be where they are
// rewritten. Refuse that before anything moves.
for (const p of projectDirs) {
  const target = path.join(projectsDir, p.newName);
  const vacated = projectDirs.some((o) => o !== p && o.name === p.newName && o.newName !== o.name);
  if (p.newName === p.name || vacated || !fs.existsSync(target)) continue;
  const taken = new Set(fs.readdirSync(target));
  const shared = fs.readdirSync(path.join(projectsDir, p.name)).filter((e) => taken.has(e));
  if (shared.length) fail(`Claude session folder ${p.newName} already exists and shares ${shared.join(', ')} with ${p.name}. Nothing moved. Merge or remove one of them first.`);
}

// Claude Code's JSON records are read once before anything moves too: one that is no valid JSON would stop the move
// halfway, with the folders at their new paths. Windows PowerShell writes a byte order mark: it is no part of the JSON.
const BOM = '\uFEFF';
const jsonOf = (text) => JSON.parse(text.startsWith(BOM) ? text.slice(1) : text);
const claudeRecords = [[path.join(HOME, '.claude.json'), 'Claude Code ~/.claude.json'],
  ...['settings.json', 'settings.local.json', path.join('plugins', 'installed_plugins.json'), path.join('plugins', 'known_marketplaces.json')].map((f) => [path.join(HOME, '.claude', f), `Claude Code ${f}`])];
for (const [file] of claudeRecords) {
  const text = exists(file) ? fs.readFileSync(file, 'utf8') : '';
  if (!rw.mentions(text)) continue;
  // The program's own message quotes the file, which can hold keys.
  try { jsonOf(text); } catch { fail(`${file} is no valid JSON (a comma too many, or a comment?). Nothing moved. Repair it, then run this again.`); }
}

// Every folder must be free to rename before the first one moves: a folder that a
// program holds open (an Explorer window, an editor, a terminal whose current folder
// is inside it) fails with EBUSY or EPERM, and would stop the move halfway. Each is
// renamed to a sibling name and straight back.
if (APPLY && !ALREADY) {
  const held = [];
  for (const s of steps) {
    const probe = `${s.src}.move-check-${process.pid}`;
    try {
      fs.renameSync(s.src, probe);
      fs.renameSync(probe, s.src);
    } catch (e) {
      if (exists(probe) && !exists(s.src)) fs.renameSync(probe, s.src);
      held.push(`  ${s.src}: ${e.code || e.message}`);
    }
  }
  if (held.length) {
    fail(`nothing changed: these folders cannot be renamed now, because a program has something in them open:\n${held.join('\n')}\n` +
      'Close it (an Explorer window, an editor or Obsidian, another terminal whose current folder is inside), then run this again. ' +
      "Resource Monitor finds it: CPU tab, Associated Handles, search the folder's path.");
  }
}

if (APPLY) {
  backupDir = path.resolve(opt('--backup') || defaultBackupDir());
  fs.mkdirSync(path.join(backupDir, 'files'), { recursive: true });
  manifest.moves = moves;
  saveManifest();
}

const report = [];
const note = (step, items, detail = '') => report.push({ step, items, detail });

// Git's linked worktrees (the desktop app makes them under .claude\worktrees) name
// their repository, and it names them, by absolute path. Listed before the folders
// move, repaired with git worktree repair after.
const worktrees = [];
for (const m of moves) {
  const repo = ALREADY ? m.to : m.from;
  if (!isDir(path.join(repo, '.git'))) continue;
  let out = '';
  try { out = execFileSync('git', ['-C', repo, 'worktree', 'list', '--porcelain'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: GIT_MAX_BUFFER }); } catch (e) {
    console.warn(`  the git worktrees of ${repo} could not be listed (${gitFailure(e)}), so they are not repaired: if it has any, run git worktree repair <each worktree's folder> in ${m.to} after the move`);
    continue;
  }
  const paths = [...out.matchAll(/^worktree (.+)$/gm)].map((x) => normalizeWinPath(x[1].trim())).slice(1);
  if (paths.length) worktrees.push({ repo: m.to, paths: paths.map((p) => finalOf(p)) });
}

// ------------------------------------------------------------------ 1. folders

if (!ALREADY) {
  if (APPLY) {
    steps.forEach((s, i) => {
      try {
        // Tests only: make one rename fail, to exercise the undo below.
        if (process.env.DODD_MOVE_TEST_FAIL_STEP === String(i)) throw Object.assign(new Error('test failure'), { code: 'EBUSY' });
        makeParents(s.dst);
        rename(s.src, s.dst);
      } catch (e) {
        // A rename failed after the check (something opened a file since): put back
        // the folders already moved, so nothing is left half done.
        const done = [...manifest.renames].reverse();
        const notUndone = [];
        for (const r of done) {
          try { fs.renameSync(r.dst, r.src); } catch (u) { notUndone.push(`  ${r.dst} -> ${r.src}: ${u.code || u.message}`); }
        }
        manifest.renames = [];
        removeDirs(manifest.dirs);
        manifest.dirs = [];
        saveManifest();
        fail(notUndone.length
          ? `could not rename ${s.src} (${e.code || e.message}), and could not put back:\n${notUndone.join('\n')}\nRename those back by hand; no records were changed.`
          : `could not rename ${s.src} (${e.code || e.message}): put back the ${done.length} folder(s) already moved. Nothing changed. Close what holds it open, then run this again.`);
      }
    });
  }
  note('folders', steps.length, steps.map((s) => `${s.src} -> ${s.dst}`).join('\n    '));
}
if (worktrees.length) {
  let repaired = 0;
  for (const w of worktrees) {
    const present = w.paths.filter((p) => !APPLY || exists(p));
    repaired += present.length;
    if (!APPLY || !present.length) continue;
    const gitdirs = walk(path.join(w.repo, '.git', 'worktrees'), (p) => path.basename(p) === 'gitdir');
    for (const f of [...gitdirs, ...present.map((p) => path.join(p, '.git'))]) if (exists(f) && fs.statSync(f).isFile()) backup(f);
    try { execFileSync('git', ['-C', w.repo, 'worktree', 'repair', ...present], { stdio: 'ignore' }); } catch (e) { console.warn(`  git worktree repair in ${w.repo} failed (${e.message.split('\n')[0]}): run it there by hand`); }
  }
  note('git worktrees (git worktree repair)', repaired, worktrees.flatMap((w) => w.paths).join('\n    '));
}

// Junctions are made at the end; a path that is a junction now would be followed.
const junctions = ALREADY ? [] : opts('--junction').map((j) => normalizeWinPath(j));
for (const j of junctions) if (!moves.some((m) => lower(m.from) === lower(j))) fail(`--junction ${j} is not one of the moved folders`);

// ------------------------------------------------------------------ 2. Claude Code

let transcripts = 0;
let cwdFields = 0;
const keyRenames = [];
if (projectDirs.length) {
  // A folder renamed into another's old name waits until that one is renamed.
  const queue = projectDirs.filter((p) => p.newName !== p.name);
  const ordered = [];
  while (queue.length) {
    let i = queue.findIndex((p) => !queue.some((o) => o !== p && o.name === p.newName));
    if (i < 0) i = 0; // a swap: the merge below keeps both apart
    ordered.push(...queue.splice(i, 1));
  }
  for (const { name, newName } of ordered) {
    keyRenames.push(`${name} -> ${newName}`);
    if (!APPLY) continue;
    const dir = path.join(projectsDir, name);
    const target = path.join(projectsDir, newName);
    if (!exists(target)) rename(dir, target);
    else for (const e of fs.readdirSync(dir)) {
      if (exists(path.join(target, e))) console.warn(`  kept apart (already in ${newName}): ${e}`);
      else rename(path.join(dir, e), path.join(target, e));
    }
  }
  for (const { name, newName, files } of projectDirs) {
    for (const relative of files) {
      const f = path.join(projectsDir, APPLY ? newName : name, relative);
      const text = fs.readFileSync(f, 'utf8');
      if (!rw.mentions(text)) continue;
      let n = 0;
      const next = text.replace(/"cwd":"((?:[^"\\]|\\.)*)"/g, (all, v) => {
        const r = rw.text(v);
        if (r === v) return all;
        n++;
        return `"cwd":"${r}"`;
      });
      if (!n) continue;
      transcripts++;
      cwdFields += n;
      if (APPLY) { backup(f); writeAtomic(f, next); }
    }
  }
}
note('Claude Code session folders', keyRenames.length, keyRenames.join('\n    '));
note('Claude Code transcripts (cwd fields)', transcripts, `${cwdFields} field(s)`);

function rewriteJsonFile(file, label) {
  if (!exists(file)) return 0;
  const text = fs.readFileSync(file, 'utf8');
  if (!rw.mentions(text)) return 0;
  const before = rw.count;
  const indent = (/^\uFEFF?\{\r?\n([ \t]+)/.exec(text) || [, ''])[1] || undefined;
  const data = rewriteJson(jsonOf(text), rw, { keys: true });
  const n = rw.count - before;
  if (n && APPLY) { backup(file); writeAtomic(file, (text.startsWith(BOM) ? BOM : '') + JSON.stringify(data, null, indent) + (text.endsWith('\n') ? '\n' : '')); }
  if (n) note(label, 1, `${file} (${n} path(s))`);
  return n;
}
for (const [file, label] of claudeRecords) rewriteJsonFile(file, label);

const historyFile = path.join(HOME, '.claude', 'history.jsonl');
if (exists(historyFile)) {
  const text = fs.readFileSync(historyFile, 'utf8');
  let n = 0;
  const next = text.split('\n').map((line) => {
    if (!line.trim() || !rw.mentions(line)) return line;
    try {
      const o = JSON.parse(line);
      if (typeof o.project !== 'string') return line;
      const p = rw.text(o.project);
      if (p === o.project) return line;
      n++;
      o.project = p;
      return JSON.stringify(o);
    } catch {
      return line;
    }
  }).join('\n');
  if (n && APPLY) { backup(historyFile); writeAtomic(historyFile, next); }
  note('Claude Code prompt history', n, 'lines');
}

// ------------------------------------------------------------------ 3. desktop app

// Where the app keeps its data depends on how it was installed: the Store/MSIX
// build under %LOCALAPPDATA%\Claude-Data\<package>, the regular installer under
// %APPDATA%\Claude. Both have the same layout; every folder that has it counts.
function desktopBases() {
  const out = [];
  const claudeData = path.join(LOCALAPPDATA, 'Claude-Data');
  if (isDir(claudeData)) for (const p of fs.readdirSync(claudeData)) if (isDir(path.join(claudeData, p))) out.push(path.join(claudeData, p));
  out.push(path.join(APPDATA, 'Claude'));
  return out.filter((b) => ['claude-code-sessions', 'git-worktrees.json', 'claude_desktop_config.json', 'git-shadow'].some((n) => exists(path.join(b, n))));
}

let desktopFiles = 0;
let shadowFiles = 0;
{
  for (const base of desktopBases()) {
    const files = [
      ...walk(path.join(base, 'claude-code-sessions'), (p) => p.endsWith('.json')),
      path.join(base, 'git-worktrees.json'),
      path.join(base, 'claude_desktop_config.json'),
    ];
    for (const f of files) {
      if (!exists(f)) continue;
      const text = fs.readFileSync(f, 'utf8');
      if (!rw.mentions(text)) continue;
      let data;
      try { data = JSON.parse(text); } catch { continue; }
      const before = rw.count;
      const next = rewriteJson(data, rw, { keys: true });
      if (rw.count === before) continue;
      desktopFiles++;
      if (APPLY) { backup(f); writeAtomic(f, JSON.stringify(next)); }
    }
    // git-shadow/<id>/ and <id>-gitdir/: the app's shadow repositories point at the
    // real repository through small text files (shadow-of, commondir, gitdir, config).
    const shadow = path.join(base, 'git-shadow');
    if (isDir(shadow)) {
      for (const dir of fs.readdirSync(shadow)) {
        for (const name of ['shadow-of', 'commondir', 'gitdir', 'config']) {
          const f = path.join(shadow, dir, name);
          if (!exists(f) || fs.statSync(f).size > 64 * 1024) continue;
          const text = fs.readFileSync(f, 'utf8');
          if (!rw.mentions(text)) continue;
          const next = rw.text(text);
          if (next === text) continue;
          shadowFiles++;
          if (APPLY) { backup(f); writeAtomic(f, next); }
        }
      }
    }
  }
}
note('Claude desktop app records', desktopFiles, 'files');
note('Claude desktop app shadow-git links', shadowFiles, 'files');

// Claude Code's session overview (`claude` agents view) groups sessions by the
// cwd in ~/.claude/jobs/<id>/state.json; it also keeps the transcript path.
let jobRecords = 0;
for (const f of walk(path.join(HOME, '.claude', 'jobs'), (p) => path.basename(p) === 'state.json')) {
  const text = fs.readFileSync(f, 'utf8');
  if (!rw.mentions(text)) continue;
  let data;
  try { data = JSON.parse(text); } catch { continue; }
  const before = rw.count;
  const next = rewriteJson(data, rw);
  if (rw.count === before) continue;
  jobRecords++;
  const indent = (/^\{\r?\n([ \t]+)/.exec(text) || [, ''])[1] || undefined;
  if (APPLY) { backup(f); writeAtomic(f, JSON.stringify(next, null, indent) + (text.endsWith('\n') ? '\n' : '')); }
}
note('Claude Code session overview records', jobRecords, 'files');

// ------------------------------------------------------------------ 4. Codex

const codex = path.join(HOME, '.codex');
const byteLen = (s) => Buffer.byteLength(s, 'utf8');
const threadHistoryDbs = isDir(codex) ? fs.readdirSync(codex).filter((n) => /^thread_history_\d+\.sqlite$/.test(n)).map((n) => path.join(codex, n)) : [];

// Codex's thread history (thread_history_*.sqlite) indexes the session files by
// byte offset, so a rewritten line must keep its length: a shorter one is padded
// with spaces before its line break (valid JSON), and one that would grow is left
// as it is and reported. A file whose stored offset runs past its end lost bytes in
// an earlier move (before this rule): its first line gets them back as padding.
const projected = new Map(); // thread id -> next_rollout_byte_offset
for (const file of threadHistoryDbs) {
  try {
    const db = await openSqlite(file, { readonly: true });
    for (const r of db.all('select thread_id id, next_rollout_byte_offset off from thread_history_projection_state')) projected.set(r.id, r.off);
    db.close();
  } catch { /* another schema: nothing to align */ }
}
const underTarget = (p) => moves.some((m) => under(p, m.to));

let rollouts = 0;
let rolloutLines = 0;
let rolloutsKept = 0;
let rolloutsRepaired = 0;
for (const f of walk(path.join(codex, 'sessions'), (p) => p.endsWith('.jsonl'))) {
  const text = fs.readFileSync(f, 'utf8');
  const id = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/i.exec(f)?.[1];
  const lines = text.split('\n');
  let changed = 0;
  lines.forEach((line, i) => {
    if (!rw.mentions(line)) return;
    const cr = line.endsWith('\r') ? '\r' : '';
    const body = cr ? line.slice(0, -1) : line;
    let o;
    try { o = JSON.parse(body); } catch { return; }
    if (typeof o.payload?.cwd !== 'string') return; // only the recorded working folder; message text stays as written
    const cwd = rw.text(o.payload.cwd);
    if (cwd === o.payload.cwd) return;
    const enc = (v) => JSON.stringify(v);
    let next = body.includes(`"cwd":${enc(o.payload.cwd)}`) ? body.replace(`"cwd":${enc(o.payload.cwd)}`, `"cwd":${enc(cwd)}`) : JSON.stringify({ ...o, payload: { ...o.payload, cwd } });
    const pad = byteLen(body) - byteLen(next);
    if (pad < 0) { rolloutsKept++; return; }
    lines[i] = next + ' '.repeat(pad) + cr;
    changed++;
  });
  // Bytes an earlier move removed, if the thread history says so (at most 64, on a
  // first line that now names a moved-to folder).
  const missing = id && projected.has(id) ? projected.get(id) - byteLen(text) : 0;
  let repaired = false;
  if (missing > 0 && missing <= 64) {
    try {
      const first = JSON.parse(lines[0].replace(/\r$/, ''));
      if (first.type === 'session_meta' && typeof first.payload?.cwd === 'string' && underTarget(rw.text(first.payload.cwd))) {
        const cr = lines[0].endsWith('\r') ? '\r' : '';
        lines[0] = lines[0].replace(/\r$/, '') + ' '.repeat(missing) + cr;
        repaired = true;
      }
    } catch { /* not a session file we understand */ }
  }
  if (!changed && !repaired) continue;
  if (changed) { rollouts++; rolloutLines += changed; }
  if (repaired) rolloutsRepaired++;
  if (APPLY) { backup(f); writeAtomic(f, lines.join('\n')); }
}
note('Codex sessions', rollouts, `session files (${rolloutLines} working-folder records)`);
if (rolloutsRepaired) note('Codex sessions realigned with their thread history', rolloutsRepaired, 'files (bytes an earlier move removed)');
if (rolloutsKept) note('Codex records left as they are (the new path is longer)', rolloutsKept, 'lines; resume those sessions from the new folder');

let codexRows = 0;
if (isDir(codex)) {
  for (const name of fs.readdirSync(codex).filter((n) => /^state_\d+\.sqlite$/.test(n))) {
    const file = path.join(codex, name);
    const db = await openSqlite(file, { readonly: true });
    const targets = [['threads', 'cwd'], ['project_roots', 'path']];
    const updates = [];
    for (const [table, col] of targets) {
      let rows = [];
      try { rows = db.all(`select rowid as id, "${col}" as v from "${table}"`); } catch { continue; }
      for (const r of rows) {
        const v = rw.text(r.v);
        if (typeof r.v === 'string' && v !== r.v) updates.push([table, col, r.id, v]);
      }
    }
    db.close();
    codexRows += updates.length;
    if (updates.length && APPLY) {
      backup(file);
      for (const side of ['-wal', '-shm']) if (exists(file + side)) backup(file + side);
      const w = await openSqlite(file);
      w.transaction(() => { for (const [t, c, id, v] of updates) w.run(`update "${t}" set "${c}" = ? where rowid = ?`, v, id); });
      w.close();
    }
  }
}
note('Codex thread index', codexRows, 'rows');

// thread_history_*.sqlite (newer Codex): each item's JSON records the working folder
// ("cwd") and the files it changed ("path"). Those fields follow the move; message
// text and command output stay as written. Rows are prefiltered in SQL on the moved
// folders' names, because the file can be hundreds of MB.
const PATH_KEYS = new Set(['cwd', 'path']);
function rewritePathKeys(v) {
  if (Array.isArray(v)) return v.map(rewritePathKeys);
  if (v && typeof v === 'object') {
    const out = {};
    for (const [k, x] of Object.entries(v)) out[k] = PATH_KEYS.has(k) && typeof x === 'string' ? rw.text(x) : rewritePathKeys(x);
    return out;
  }
  return v;
}
const names = [...new Set(spellings.map((m) => path.basename(m.from).toLowerCase()))];
let historyRows = 0;
for (const file of threadHistoryDbs) {
  const db = await openSqlite(file, { readonly: true });
  const updates = [];
  for (const table of ['thread_items', 'thread_realtime_items']) {
    let rows = [];
    try {
      rows = db.all(`select rowid as id, item_json as v from "${table}" where ${names.map(() => 'instr(lower(item_json), ?) > 0').join(' or ')}`, ...names);
    } catch { continue; }
    for (const r of rows) {
      if (typeof r.v !== 'string' || !rw.mentions(r.v)) continue;
      let o;
      try { o = JSON.parse(r.v); } catch { continue; }
      const next = JSON.stringify(rewritePathKeys(o));
      if (next !== JSON.stringify(o)) updates.push([table, r.id, next]);
    }
  }
  db.close();
  historyRows += updates.length;
  if (updates.length && APPLY) {
    backup(file);
    for (const side of ['-wal', '-shm']) if (exists(file + side)) backup(file + side);
    const w = await openSqlite(file);
    w.transaction(() => { for (const [t, id, v] of updates) w.run(`update "${t}" set item_json = ? where rowid = ?`, v, id); });
    w.close();
  }
}
if (threadHistoryDbs.length) note('Codex thread history', historyRows, 'items (working folders and changed-file paths)');

const codexConfig = path.join(codex, 'config.toml');
if (exists(codexConfig)) {
  const text = fs.readFileSync(codexConfig, 'utf8');
  const before = rw.count;
  const next = text.split('\n').map((l) => (/^\s*\[projects\./.test(l) ? rw.text(l) : l)).join('\n');
  const n = rw.count - before;
  if (n && APPLY) { backup(codexConfig); writeAtomic(codexConfig, next); }
  note('Codex trusted projects', n, 'entries');
}

// ------------------------------------------------------------------ 5. files in the moved folders

const REF_FILES = ['CLAUDE.md', 'AGENTS.md', 'dodd.config.yaml', 'jarvis.config.yaml', 'content.yaml',
  path.join('.claude', 'settings.json'), path.join('.claude', 'settings.local.json'), path.join('.claude', 'launch.json')];
// package.json and pnpm-lock.yaml anywhere in a moved checkout (a pack links the
// core's packages with link:../...), skipping what pnpm, git and builds own.
const SKIP_DIRS = new Set(['node_modules', '.git', '.next', 'dist', 'build', 'coverage', '.turbo']);
function packageFiles(dir, out = []) {
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name) && !e.name.startsWith('.next')) packageFiles(p, out); }
    else if (e.name === 'package.json' || e.name === 'pnpm-lock.yaml') out.push(p);
  }
  return out;
}
// A reference counts when its target exists: before the move at the old path, after
// it at the new one.
const existsAt = (oldTarget, newTarget) => exists(APPLY || ALREADY ? newTarget : oldTarget);
// pnpm-lock.yaml: a link: under importers/<dir> is relative to that importer's folder.
function rewriteLock(text, oldRoot, newRoot) {
  let section = '';
  let importer = null;
  let count = 0;
  const lines = text.split('\n').map((line) => {
    const top = /^(\S[^:]*):/.exec(line);
    if (top) { section = top[1]; importer = null; return line; }
    const imp = section === 'importers' && /^ {2}(\S.*):\s*$/.exec(line);
    if (imp) { importer = imp[1].replace(/^'(.*)'$/, '$1'); return line; }
    if (importer === null || !line.includes('link:')) return line;
    const sub = importer === '.' ? '' : importer.split('/').join('\\');
    const r = rewriteRelative(line, { oldDir: path.join(oldRoot, sub), newDir: path.join(newRoot, sub), finalOf, existsAt });
    count += r.count;
    return r.text;
  });
  return { text: lines.join('\n'), count };
}

let refFiles = 0;
const refList = [];
const seenRef = new Set();
for (const m of moves) {
  const dir = at(m);
  // Folders of other moves inside this one are handled as their own move.
  const own = (f) => !moves.some((o) => o !== m && under(at(o), dir) && under(f, at(o)));
  const files = [...REF_FILES.map((f) => path.join(dir, f))];
  try { for (const f of fs.readdirSync(dir)) if (/\.(bat|cmd|ps1)$/i.test(f)) files.push(path.join(dir, f)); } catch { /* moved parent: handled */ }
  files.push(...packageFiles(dir));
  for (const f of files) {
    if (!exists(f) || !own(f) || seenRef.has(lower(f))) continue;
    seenRef.add(lower(f));
    const text = fs.readFileSync(f, 'utf8');
    const before = rw.count;
    let next = rw.text(text);
    let n = rw.count - before;
    // Where the file was and is: the same place relative to its moved folder.
    const sub = path.relative(dir, path.dirname(f));
    if (path.basename(f) === 'pnpm-lock.yaml') {
      const r = rewriteLock(next, path.join(m.from, sub), path.join(m.to, sub));
      next = r.text;
      n += r.count;
    } else {
      const r = rewriteRelative(next, { oldDir: path.join(m.from, sub), newDir: path.join(m.to, sub), finalOf, existsAt });
      next = r.text;
      n += r.count;
    }
    if (!n) continue;
    refFiles++;
    refList.push(`${path.relative(path.dirname(dir), f)} (${n})`);
    if (APPLY) { backup(f); writeAtomic(f, next); }
  }
}
note('files that name these folders', refFiles, refList.join(', '));

// ------------------------------------------------------------------ 6. Dodd run history

let runRows = 0;
for (const m of moves) {
  for (const sd of ['.dodd', '.jarvis']) {
    const file = path.join(at(m), sd, 'jobs', 'run-state.db');
    if (!exists(file)) continue;
    const db = await openSqlite(file, { readonly: true });
    const rows = db.all('select id, log_path from job_runs where log_path is not null')
      .map((r) => [r.id, rw.text(r.log_path), r.log_path]).filter(([, v, old]) => v !== old);
    db.close();
    runRows += rows.length;
    if (rows.length && APPLY) {
      backup(file);
      for (const side of ['-wal', '-shm']) if (exists(file + side)) backup(file + side);
      const w = await openSqlite(file);
      w.transaction(() => { for (const [id, v] of rows) w.run('update job_runs set log_path = ? where id = ?', v, id); });
      w.close();
    }
  }
}
note('Dodd run history (log paths)', runRows, 'rows');

// ------------------------------------------------------------------ 7. shortcuts

let desktops = [path.join(HOME, 'Desktop')];
if (!opt('--home')) {
  // The real Desktop may be redirected (OneDrive); ask Windows for it.
  try {
    const d = execFileSync(windowsPowerShell(), ['-NoProfile', '-Command', "[Environment]::GetFolderPath('Desktop')"], { encoding: 'utf8' }).trim();
    if (d && !desktops.some((x) => lower(x) === lower(d))) desktops.push(d);
  } catch { /* keep the default */ }
}
const lnks = desktops.flatMap((d) => { try { return fs.readdirSync(d).filter((f) => f.toLowerCase().endsWith('.lnk')).map((f) => path.join(d, f)); } catch { return []; } });
let shortcuts = 0;
if (lnks.length) {
  const ps = [
    'param([string]$List, [string]$Out)',
    '$sh = New-Object -ComObject WScript.Shell',
    '$r = foreach ($p in (Get-Content -LiteralPath $List)) { $l = $sh.CreateShortcut($p); [pscustomobject]@{ path = [string]$p; target = $l.TargetPath; dir = $l.WorkingDirectory; args = $l.Arguments } }',
    '@($r) | ConvertTo-Json -Compress | Set-Content -LiteralPath $Out -Encoding utf8',
  ].join('\n');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'move-lnk-'));
  fs.writeFileSync(path.join(tmp, 'read.ps1'), ps);
  fs.writeFileSync(path.join(tmp, 'list.txt'), lnks.join('\n'));
  execFileSync(windowsPowerShell(), ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(tmp, 'read.ps1'), '-List', path.join(tmp, 'list.txt'), '-Out', path.join(tmp, 'out.json')]);
  const found = [].concat(JSON.parse(fs.readFileSync(path.join(tmp, 'out.json'), 'utf8').replace(/^﻿/, '')));
  const changes = found.map((s) => ({ ...s, nt: rw.text(s.target || ''), nd: rw.text(s.dir || ''), na: rw.text(s.args || '') }))
    .filter((s) => s.nt !== (s.target || '') || s.nd !== (s.dir || '') || s.na !== (s.args || ''));
  shortcuts = changes.length;
  if (changes.length && APPLY) {
    for (const c of changes) backup(c.path);
    const write = [
      'param([string]$In)',
      '$sh = New-Object -ComObject WScript.Shell',
      'foreach ($c in (Get-Content -LiteralPath $In -Raw | ConvertFrom-Json)) { $l = $sh.CreateShortcut($c.path); $l.TargetPath = $c.nt; $l.WorkingDirectory = $c.nd; $l.Arguments = $c.na; $l.Save() }',
    ].join('\n');
    fs.writeFileSync(path.join(tmp, 'write.ps1'), write);
    fs.writeFileSync(path.join(tmp, 'in.json'), JSON.stringify(changes));
    execFileSync(windowsPowerShell(), ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(tmp, 'write.ps1'), '-In', path.join(tmp, 'in.json')]);
  }
  note('desktop shortcuts', shortcuts, changes.map((c) => path.basename(c.path)).join(', '));
  fs.rmSync(tmp, { recursive: true, force: true });
}

// What the move left in each file it changed: a rollback keeps a copy of whatever differs from this later.
if (APPLY) {
  // One that cannot be read now has none, and so is kept at a rollback.
  for (const f of manifest.files) try { if (exists(f.path)) f.after = hashOf(f.path); } catch { /* see above */ }
  saveManifest();
}

// ------------------------------------------------------------------ 8. junctions

for (const j of junctions) {
  const target = finalOf(j);
  if (APPLY) {
    try {
      fs.symlinkSync(target, j, 'junction');
    } catch (e) {
      fail(`the folders are moved, but there is no link at ${j} (${e.code || e.message}). Nothing there was changed.\nTo undo the move, clear that place first, then run: node ${path.join(finalOf(CORE), 'ops', 'scripts', 'move-workspace.mjs')} --rollback "${path.join(backupDir, 'manifest.json')}"`);
    }
    manifest.junctions.push({ path: j, target });
    saveManifest();
  }
}
if (junctions.length) note('junctions at old paths', junctions.length, junctions.map((j) => `${j} -> ${finalOf(j)}`).join('\n    '));

// ------------------------------------------------------------------ 9. install
// pnpm's links in node_modules are junctions to absolute paths, so a moved checkout
// (and one that links a moved core) needs pnpm install. The core goes first, then
// ensure-native, from the core's new place.

const coreAfter = normalizeWinPath(finalOf(CORE));
const checkouts = moves.filter((m) => exists(path.join(at(m), 'package.json'))).map((m) => m.to)
  .sort((a, b) => Number(lower(b) === lower(coreAfter)) - Number(lower(a) === lower(coreAfter)));
if (flag('--install')) {
  if (!APPLY && !ALREADY) note('pnpm install (with --apply)', checkouts.length, checkouts.join(', '));
  else {
    for (const d of checkouts) {
      console.log(`\n== pnpm install in ${d}`);
      if (runPnpm(['install', '--config.confirm-modules-purge=false'], { cwd: d }) !== 0) fail(`pnpm install failed in ${d}. The folders are moved; run it there by hand, or undo with --rollback.`);
      if (lower(d) === lower(coreAfter)) {
        const r = spawnSync(process.execPath, [path.join(coreAfter, 'ops', 'scripts', 'ensure-native.mjs')], { stdio: 'inherit', cwd: coreAfter });
        if (r.status !== 0) fail('ensure-native failed in the core. The folders are moved; run it there by hand.');
      }
    }
    note('pnpm install', checkouts.length, checkouts.join(', '));
  }
}

// ------------------------------------------------------------------ report

console.log(APPLY ? 'move-workspace: done.' : 'move-workspace: dry run (nothing changed). Run again with --apply.');
for (const r of report) {
  console.log(`  ${r.step.padEnd(40)} ${String(r.items).padStart(6)}${r.detail ? `  ${r.detail.includes('\n') ? '\n    ' + r.detail : r.detail}` : ''}`);
}
if (APPLY) {
  console.log(`\nBackup and undo record: ${path.join(backupDir, 'manifest.json')}`);
  console.log(`To undo everything: node ${path.join(finalOf(CORE), 'ops', 'scripts', 'move-workspace.mjs')} --rollback "${path.join(backupDir, 'manifest.json')}"`);
  if (junctions.length) console.log('Junctions point the old paths at the new folders. Start Claude Code and Codex from the new paths: starting them from an old path files new sessions under the old name.');
}
