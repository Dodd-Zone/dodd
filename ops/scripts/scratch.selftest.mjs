#!/usr/bin/env node
// Self-test for lib/scratch.mjs and scratch-sweep.mjs. Everything happens in one temporary
// folder: the helper runs in child processes whose temp folder is that one, and the sweeper runs
// on a fake root there. Nothing outside it is touched; the "outside" folders that links point at
// are inside it too, and the test checks they survive.
//
//   node ops/scripts/scratch.selftest.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { MARKER_FILE, SCRATCH_DIRNAME, createScratch, ensureRoot, isPidAlive, longPath, newestChange, readMarker, removeTree, scratchRoot, treeSize } from './lib/scratch.mjs';
import { apply, decide, plan } from './scratch-sweep.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const LIB = pathToFileURL(path.join(HERE, 'lib', 'scratch.mjs')).href;
const SWEEP = path.join(HERE, 'scratch-sweep.mjs');
const BASE = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dodd-scratch-selftest-')));
const win = process.platform === 'win32';
const HOUR = 3_600_000;
const MIB = 1024 * 1024;
// Removed on any exit, a crashed run included. Links inside are removed as links by rmSync.
process.on('exit', () => { try { fs.rmSync(BASE, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch (e) { console.log(`(cleanup: ${e.message})`); } });
let passed = 0;
let failed = 0;
const check = (name, cond, detail = '') => {
  if (cond) passed++;
  else { failed++; console.log(`FAIL ${name}${detail ? `\n     ${String(detail).slice(0, 800)}` : ''}`); }
};
const put = (file, text = 'x') => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const link = (target, at) => fs.symlinkSync(target, at, win ? 'junction' : 'dir');
const isLink = (p) => { try { return fs.lstatSync(p).isSymbolicLink(); } catch { return false; } };
const exists = (p) => { try { fs.lstatSync(p); return true; } catch { return false; } };
// The aging helpers below set only mtime, so the older tests judge by mtime; the default (mtime, ctime, birthtime) has its own tests.
const MTIME = { newest: (st) => st.mtimeMs };
const ago = (h) => new Date(Date.now() - h * HOUR).toISOString();

// ------------------------------------------------------------------ the helper, in child processes

const fakeTmp = path.join(BASE, 'tmp');
fs.mkdirSync(fakeTmp);
const childEnv = { ...process.env, TMPDIR: fakeTmp, TEMP: fakeTmp, TMP: fakeTmp, T3CODE_THREAD_ID: 'thread-selftest' };
const rootOfChild = path.join(fakeTmp, SCRATCH_DIRNAME);
const childFile = path.join(BASE, 'child.mjs');
fs.writeFileSync(childFile, `
import fs from 'node:fs';
import path from 'node:path';
import { createScratch } from ${JSON.stringify(LIB)};
const mode = process.argv[2];
const opts = mode === 'keep' ? { keep: true } : mode === 'keepUntil' ? { keepUntil: new Date(Date.now() + 3600e3) } : {};
if (mode === 'before') opts.beforeRemove = (d) => console.log('BEFORE ' + fs.existsSync(path.join(d, 'work.txt')));
let s;
const host = () => process.on('SIGTERM', () => setTimeout(() => { console.log('HOST sees ' + fs.existsSync(s.dir)); process.exit(0); }, 300));
if (mode === 'hostbefore') host();
s = createScratch('selftest label!', opts);
if (mode === 'hostafter') host();
fs.mkdirSync(path.join(s.dir, 'deep', 'er'), { recursive: true });
fs.writeFileSync(path.join(s.dir, 'deep', 'er', 'work.txt'), 'x');
fs.writeFileSync(path.join(s.dir, 'work.txt'), 'x');
const ro = path.join(s.dir, 'readonly.txt'); fs.writeFileSync(ro, 'x'); fs.chmodSync(ro, 0o444);
console.log('DIR ' + s.dir);
if (mode === 'exit') process.exit(3);
if (mode === 'throw') throw new Error('boom');
if (mode === 'reject') Promise.reject(new Error('boom'));
if (mode === 'signal' || mode === 'hostbefore' || mode === 'hostafter') process.emit('SIGTERM', 'SIGTERM');
if (mode === 'sigint') process.emit('SIGINT', 'SIGINT');
if (mode === 'late-keep') s.keep(new Date(Date.now() + 7200e3));
if (mode === 'remove') { s.remove(); console.log('GONE ' + !fs.existsSync(s.dir)); }
`);
const runChild = (mode) => {
  const r = spawnSync(process.execPath, [childFile, mode], { encoding: 'utf8', env: childEnv });
  const dir = /^DIR (.+)$/m.exec(r.stdout)?.[1]?.trim();
  return { ...r, dir, out: `${r.stdout}${r.stderr}` };
};

{
  const r = runChild('normal');
  check('helper: a folder is made under <tmp>/dodd-scratch, named <run-id>-<label>', !!r.dir && path.dirname(r.dir) === rootOfChild && /^\d{8}T\d{6}Z-\d+-[0-9a-f]{4}-selftest_label_$/.test(path.basename(r.dir)), r.out);
  check('helper: normal exit removes it (nested folders, a read-only file)', r.status === 0 && !exists(r.dir), r.out);
  check('helper: the root itself stays', fs.existsSync(rootOfChild));
}
for (const [mode, code] of [['exit', 3], ['throw', 1], ['reject', 1], ['signal', 143], ['sigint', 130]]) {
  const r = runChild(mode);
  check(`helper: ${mode} removes the folder (exit ${code})`, r.status === code && !!r.dir && !exists(r.dir), `${r.status}: ${r.out}`);
}
{
  const r = runChild('before');
  check('helper: beforeRemove runs while the folder still exists', /BEFORE true/.test(r.out) && !exists(r.dir), r.out);
  const m = runChild('remove');
  check('helper: remove() deletes at once and is safe to repeat at exit', /GONE true/.test(m.out) && m.status === 0, m.out);
}
{
  for (const mode of ['hostbefore', 'hostafter']) {
    const r = runChild(mode);
    check(`helper: a host that handles SIGTERM itself (${mode}) keeps its folder while it finishes, and the folder goes at exit`, /HOST sees true/.test(r.out) && r.status === 0 && !!r.dir && !exists(r.dir), `${r.status}: ${r.out}`);
  }
  const cwdA = path.join(BASE, 'cwd-a');
  fs.mkdirSync(cwdA);
  const rel = spawnSync(process.execPath, [childFile, 'keep'], { encoding: 'utf8', cwd: cwdA, env: { ...childEnv, TMPDIR: 'rel-tmp', TEMP: 'rel-tmp', TMP: 'rel-tmp' } });
  const relDir = /^DIR (.+)$/m.exec(rel.stdout)?.[1]?.trim();
  check('helper: a relative TMPDIR/TEMP gives an absolute scratch root', !!relDir && path.isAbsolute(relDir) && path.dirname(relDir) === path.join(cwdA, 'rel-tmp', SCRATCH_DIRNAME) && exists(relDir), `${rel.stdout}${rel.stderr}`);
}
const keptDirs = {};
for (const mode of ['keep', 'keepUntil', 'late-keep']) {
  const r = runChild(mode);
  keptDirs[mode] = r.dir;
  const m = r.dir && readMarker(r.dir);
  check(`helper: ${mode} leaves the folder and its marker`, r.status === 0 && !!m && exists(path.join(r.dir, 'work.txt')), r.out);
  if (mode !== 'keep') check(`helper: ${mode} records keep_until`, m && Date.parse(m.keep_until) > Date.now(), JSON.stringify(m));
}
{
  const m = readMarker(keptDirs.keep);
  check('marker: pid of the (finished) creator, its parent, the thread id, platform and creation time', Number.isInteger(m?.pid) && m.pid > 0 && m.ppid === process.pid && m.thread === 'thread-selftest'
    && m.platform === process.platform && Number.isFinite(Date.parse(m.created)) && m.keep_until === null && m.schema === 1, JSON.stringify(m));
  check('marker: the pid is gone once the child ended', !isPidAlive(m.pid));
}
{
  // In this process: the default root follows os.tmpdir(), a kept handle stays, a plain one goes with remove().
  check('scratchRoot: <tmp>/dodd-scratch', scratchRoot('/x/tmp') === path.join(path.resolve('/x/tmp'), 'dodd-scratch') && path.isAbsolute(scratchRoot('rel')));
  const root = path.join(BASE, 'inproc', SCRATCH_DIRNAME);
  const a = createScratch('a', { root });
  const b = createScratch('a', { root, ownerPid: 4242 });
  check('helper: two folders with one label never collide', a.dir !== b.dir && fs.existsSync(a.dir) && fs.existsSync(b.dir));
  check('helper: ownerPid names the process whose life it belongs to', readMarker(b.dir).pid === 4242 && readMarker(a.dir).pid === process.pid);
  a.remove(); b.remove();
  check('helper: remove() takes the whole folder', !exists(a.dir) && !exists(b.dir));
  check('helper: a bad keepUntil is refused', (() => { try { createScratch('x', { root, keepUntil: 'not a date' }); return false; } catch { return true; } })());
}

// ------------------------------------------------------------------ removal safety

{
  const outside = path.join(BASE, 'outside');
  put(path.join(outside, 'precious.txt'), 'keep me');
  put(path.join(outside, 'sub', 'also.txt'), 'keep me too');
  const tree = path.join(BASE, 'tree');
  put(path.join(tree, 'a', 'b', 'f.txt'));
  link(outside, path.join(tree, 'a', 'escape'));
  const ro = path.join(tree, 'ro.txt');
  put(ro);
  fs.chmodSync(ro, 0o444);
  check('removeTree setup: the link is seen as a link', isLink(path.join(tree, 'a', 'escape')));
  const size = treeSize(tree);
  check('treeSize: counts files, enters no link', size.files >= 3 && size.bytes < 1000, JSON.stringify(size));
  removeTree(tree);
  check('removeTree: the tree is gone, including a link inside it and a read-only file', !exists(tree));
  check('removeTree: the link target and its files survive', fs.readFileSync(path.join(outside, 'precious.txt'), 'utf8') === 'keep me' && exists(path.join(outside, 'sub', 'also.txt')));
  removeTree(tree);
  check('removeTree: a missing path is not an error', true);

  // Paths past the Windows 260-character limit.
  let deep = path.join(BASE, 'long');
  while (deep.length < 330) deep = path.join(deep, 'segment-of-some-length-0123456789');
  fs.mkdirSync(longPath(deep), { recursive: true });
  fs.writeFileSync(path.join(longPath(deep), 'f.txt'), 'x');
  check('removeTree setup: a path of over 300 characters exists', deep.length > 300 && fs.existsSync(longPath(deep)));
  removeTree(path.join(BASE, 'long'));
  check('removeTree: removes a path of over 300 characters', !exists(path.join(BASE, 'long')));
}
{
  // A folder swapped for a link between the check and the listing is never emptied through the link.
  const O = path.join(BASE, 'swap-outside');
  put(path.join(O, 'precious.txt'), 'keep me');
  const attempt = (tree, which) => {
    let swapped = false;
    try {
      removeTree(tree, { beforeList: (dir) => { if (!swapped && (which === 'top' ? dir === tree : path.basename(dir) === 'sub')) { swapped = true; fs.renameSync(dir, `${dir}.moved`); link(O, dir); } } });
      return { swapped, err: null };
    } catch (e) { return { swapped, err: e }; }
  };
  for (const which of ['nested', 'top']) {
    const tree = path.join(BASE, `swap-${which}`);
    put(path.join(tree, 'sub', 'inner.txt'));
    put(path.join(tree, 'top.txt'));
    const r = attempt(tree, which);
    check(`removeTree: a ${which} folder swapped for a link before it is listed is refused and its target left whole`, r.swapped && /changed while/.test(r.err?.message ?? '') && fs.readFileSync(path.join(O, 'precious.txt'), 'utf8') === 'keep me', String(r.err));
    removeTree(tree);
    removeTree(`${tree}.moved`);
    check(`removeTree: ... and a later plain removal of the leftovers still spares the target (${which})`, fs.readFileSync(path.join(O, 'precious.txt'), 'utf8') === 'keep me');
  }
}
{
  const target = path.join(BASE, 'real-root');
  fs.mkdirSync(target);
  const l = path.join(BASE, 'linked-root');
  link(target, l);
  check('ensureRoot: a root that is a link is refused', (() => { try { ensureRoot(l); return false; } catch (e) { return /not a plain folder/.test(e.message); } })());
  const fresh = path.join(BASE, 'fresh', SCRATCH_DIRNAME);
  check('ensureRoot: creates a missing root', ensureRoot(fresh) === fresh && fs.statSync(fresh).isDirectory());
}

// ------------------------------------------------------------------ the sweeper on a fake root

const sweepRoot = path.join(BASE, 'sweep', SCRATCH_DIRNAME);
fs.mkdirSync(sweepRoot, { recursive: true });
const deadPid = spawnSync(process.execPath, ['-e', '']).pid;
const alive = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
const here = { platform: process.platform, wsl: process.env.WSL_DISTRO_NAME || null };
const entry = (name, { pid = deadPid, createdAgoH = 48, keepUntil = null, bytes = 10, marker = true, extra = {} } = {}) => {
  const dir = path.join(sweepRoot, name);
  put(path.join(dir, 'data.bin'), Buffer.alloc(bytes, 1));
  if (marker) fs.writeFileSync(path.join(dir, MARKER_FILE), JSON.stringify({ schema: 1, id: name, pid, ppid: 1, ...here, created: ago(createdAgoH), keep_until: keepUntil, ...extra }));
  return dir;
};
// The folder and the files directly in it (not deeper ones: a test puts a fresh file there on purpose).
const ageDir = (dir, h) => { const t = new Date(Date.now() - h * HOUR); for (const e of fs.readdirSync(dir, { withFileTypes: true })) if (e.isFile()) fs.utimesSync(path.join(dir, e.name), t, t); fs.utimesSync(dir, t, t); };
const outsideForLinks = path.join(BASE, 'sweep-outside');
put(path.join(outsideForLinks, 'precious.txt'), 'keep me');

const d = {
  expired: entry('r-expired'),
  recent: entry('r-recent', { createdAgoH: 1 }),
  live: entry('r-live', { pid: alive.pid, createdAgoH: 100 }),
  keepFuture: entry('r-keep-future', { createdAgoH: 100, keepUntil: new Date(Date.now() + 2 * HOUR).toISOString() }),
  keepPast: entry('r-keep-past', { createdAgoH: 2, keepUntil: ago(1) }),
  foreignYoung: entry('r-foreign-young', { createdAgoH: 72, extra: { platform: 'other-os' } }),
  foreignOld: entry('r-foreign-old', { createdAgoH: 24 * 8, extra: { platform: 'other-os' } }),
  bare: entry('r-bare-old', { marker: false }),
  bareNew: entry('r-bare-new', { marker: false }),
  garbled: entry('r-garbled', { marker: false }),
  bareBusy: entry('r-bare-busy', { marker: false }),
  bare3d: entry('r-bare-3d', { marker: false }),
  badPid: entry('r-bad-pid', { createdAgoH: 1, pid: 'abc' }),
  badTime: entry('r-bad-time', { createdAgoH: 100, extra: { created: 'yesterday' } }),
  badTimeOld: entry('r-bad-time-old', { createdAgoH: 100, extra: { created: 'yesterday' } }),
};
fs.writeFileSync(path.join(d.garbled, MARKER_FILE), '{not json');
// An idle top folder with a file changed a moment ago deep inside: still in use.
put(path.join(d.bareBusy, 'deep', 'er', 'fresh.txt'));
ageDir(d.bareBusy, 192);
ageDir(d.bare, 192);
ageDir(d.garbled, 192);
ageDir(d.bare3d, 72);
ageDir(d.badTime, 100);
ageDir(d.badTimeOld, 200);
// A folder with a link to the outside inside it, and a link and a file directly in the root.
const withLink = entry('r-with-link');
link(outsideForLinks, path.join(withLink, 'escape'));
const rootLink = path.join(sweepRoot, 'r-root-link');
link(outsideForLinks, rootLink);
fs.writeFileSync(path.join(sweepRoot, 'stray.txt'), 'x');

// A marker the sweeper cannot trust (a string pid, a time that is no date) means an unknown owner.
for (const x of [d.badPid, d.badTime, d.badTimeOld]) { const m = JSON.parse(fs.readFileSync(path.join(x, MARKER_FILE), 'utf8')); if (x === d.badPid) m.pid = 'abc'; fs.writeFileSync(path.join(x, MARKER_FILE), JSON.stringify(m)); }
ageDir(d.badTime, 100);
ageDir(d.badTimeOld, 200);

const names = (p, f) => p.entries.filter(f).map((e) => e.name).sort();
{
  const p = plan(sweepRoot, { capBytes: 1e12, ...MTIME });
  const gone = names(p, (e) => e.remove);
  check('plan: removes exactly the expired ones (owner gone and old, keep_until past, no valid marker and idle 7 days, foreign and over 7 days)',
    JSON.stringify(gone) === JSON.stringify(['r-bad-time-old', 'r-bare-old', 'r-expired', 'r-foreign-old', 'r-garbled', 'r-keep-past', 'r-with-link'].sort()), gone.join(','));
  const by = (n) => p.entries.find((e) => e.name === n);
  check('plan: a running owner is kept whatever its age', by('r-live').keep === `owner ${alive.pid} is running`, by('r-live').keep);
  check('plan: keep_until in the future keeps it', /^kept until/.test(by('r-keep-future').keep));
  check('plan: a recent folder whose owner is gone is kept (no cap pressure)', /recent/.test(by('r-recent').keep) && !by('r-recent').remove);
  check('plan: another platform\'s pid is not judged, until 7 days', /not checkable/.test(by('r-foreign-young').keep));
  check('plan: a young folder with no marker is kept', !!by('r-bare-new').keep);
  check('plan: a markerless folder with a recent change deep inside is kept although its top folder is old', !!by('r-bare-busy').keep && !by('r-bare-busy').remove, JSON.stringify(by('r-bare-busy')));
  check('plan: a link and a file in the root are left alone', /link/.test(by('r-root-link').keep) && /not a folder/.test(by('stray.txt').keep));
  check('plan: reasons are readable', /owner gone/.test(by('r-expired').remove) && /keep_until passed/.test(by('r-keep-past').remove) && /no valid owner marker/.test(by('r-bare-old').remove));
  check('plan: unknown ownership is kept: no marker 3 days old, a string pid written an hour ago, a marker time that is no date', ['r-bare-3d', 'r-bad-pid', 'r-bad-time', 'r-bare-new'].every((n) => by(n).keep && !by(n).remove && !by(n).capCandidate), JSON.stringify(['r-bare-3d', 'r-bad-pid', 'r-bad-time'].map(by)));
  // dry-run: the plan changes nothing
  check('plan: removes nothing by itself', Object.values(d).every(exists));
}
{
  // The default CLI run is a dry run.
  const r = spawnSync(process.execPath, [SWEEP, '--root', sweepRoot], { encoding: 'utf8' });
  check('cli: no flag is a dry run: lists what it would remove, removes nothing', r.status === 0 && /would remove/.test(r.stdout) && /run with --apply/.test(r.stdout) && Object.values(d).every(exists), `${r.stdout}${r.stderr}`);
  const j = spawnSync(process.execPath, [SWEEP, '--root', sweepRoot, '--dry-run', '--json'], { encoding: 'utf8' });
  check('cli: --json lists every entry with an action', (() => { try { const o = JSON.parse(j.stdout); return o.applied === false && o.entries.length === 18 && o.entries.every((e) => e.action && e.why); } catch { return false; } })(), j.stdout.slice(0, 300));
}
{
  // TOCTOU: the owner of a planned folder starts a run before --apply.
  const p = plan(sweepRoot, { capBytes: 1e12, ...MTIME });
  const mk = path.join(d.expired, MARKER_FILE);
  fs.writeFileSync(mk, JSON.stringify({ ...readMarker(d.expired), pid: alive.pid }));
  const out = apply(p);
  check('apply: looks again before removing: an owner that came back keeps its folder', exists(d.expired) && out.skipped.some((s) => s.name === 'r-expired'), JSON.stringify(out.skipped));
  check('apply: removes the rest', !exists(d.keepPast) && !exists(d.bare) && !exists(d.foreignOld) && !exists(d.garbled) && out.failed.length === 0, JSON.stringify(out));
  check('apply: a link inside a removed folder is removed as a link; its target survives', !exists(withLink) && fs.readFileSync(path.join(outsideForLinks, 'precious.txt'), 'utf8') === 'keep me');
  check('apply: kept ones stay (running owner, keep_until, recent, young foreign, no-marker young, root link, stray file)',
    [d.live, d.keepFuture, d.recent, d.foreignYoung, d.bareNew, d.bareBusy, d.bare3d, d.badPid, d.badTime, rootLink, path.join(sweepRoot, 'stray.txt')].every(exists) && isLink(rootLink));
  check('apply: nothing outside the root changed', fs.readFileSync(path.join(outsideForLinks, 'precious.txt'), 'utf8') === 'keep me' && exists(BASE));
}
{
  // The owner dies: the next sweep takes the folder; killing it is what frees it, not its age.
  // Wait for the exit event: on Linux a killed child stays a zombie (and 'alive' to kill(pid, 0)) until node reaps it.
  const gone = new Promise((resolve) => alive.once('exit', resolve));
  alive.kill();
  await gone;
  const p = plan(sweepRoot, { capBytes: 1e12, ...MTIME });
  check('plan: a folder is removable once its owner is gone', p.entries.find((e) => e.name === 'r-live').remove != null, JSON.stringify(p.entries.find((e) => e.name === 'r-live')));
}

// cap ordering: oldest first among folders whose owner is gone; running owners and keep_until are never touched
{
  const capRoot = path.join(BASE, 'cap', SCRATCH_DIRNAME);
  fs.mkdirSync(capRoot, { recursive: true });
  const mk = (name, ageH, o = {}) => {
    const dir = path.join(capRoot, name);
    put(path.join(dir, 'data.bin'), Buffer.alloc(MIB, 1));
    fs.writeFileSync(path.join(dir, MARKER_FILE), JSON.stringify({ schema: 1, pid: o.pid ?? deadPid, ...here, created: ago(ageH), keep_until: o.keepUntil ?? null }));
    return dir;
  };
  const c = { old: mk('c-old', 10), mid: mk('c-mid', 5), young: mk('c-young', 2), youngest: mk('c-youngest', 1),
    live: mk('c-live-oldest', 200, { pid: process.pid }), held: mk('c-held-older', 150, { keepUntil: new Date(Date.now() + 5 * HOUR).toISOString() }) };
  // Folders of unknown ownership (no marker; a marker with a string pid) fill the root too, but are never what the cap removes.
  const unknownA = path.join(capRoot, 'c-unknown-fresh');
  put(path.join(unknownA, 'data.bin'), Buffer.alloc(MIB, 1));
  const unknownB = path.join(capRoot, 'c-unknown-badpid');
  put(path.join(unknownB, 'data.bin'), Buffer.alloc(MIB, 1));
  fs.writeFileSync(path.join(unknownB, MARKER_FILE), JSON.stringify({ schema: 1, pid: 'abc', ...here, created: ago(300), keep_until: null }));
  const p = plan(capRoot, { capBytes: 6.5 * MIB, capMinAgeMs: 0 });
  // total 8 MiB + markers, 2 MiB of it unknown; cap 6.5 MiB: the two oldest removable (old, mid) are enough to get under.
  check('cap: removes the oldest folders whose owner is gone, until it fits', JSON.stringify(names(p, (e) => e.remove)) === JSON.stringify(['c-mid', 'c-old']), names(p, (e) => e.remove).join(','));
  check('cap: never plans a running owner, a keep_until folder or a folder of unknown ownership', ['c-live-oldest', 'c-held-older', 'c-unknown-fresh', 'c-unknown-badpid'].every((n) => !p.entries.find((e) => e.name === n).remove));
  check('cap: reports the size after the sweep', p.bytesAfter <= 6.5 * MIB + 2000 && !p.overCap, `${p.bytesAfter}`);
  const tight = plan(capRoot, { capBytes: 0.5 * MIB, capMinAgeMs: 0 });
  check('cap: protected folders can leave it over the cap, and it says so', tight.overCap && JSON.stringify(names(tight, (e) => e.remove)) === JSON.stringify(['c-mid', 'c-old', 'c-young', 'c-youngest'].sort()), names(tight, (e) => e.remove).join(','));
  check('cap: the plan lists the removals oldest first, not in directory order', JSON.stringify(p.removal.map((e) => e.name)) === JSON.stringify(['c-old', 'c-mid']), p.removal.map((e) => e.name).join(','));
  const out = apply(p);
  check('cap: --apply removes only the planned two, oldest first', !exists(c.old) && !exists(c.mid) && exists(c.young) && exists(c.youngest) && exists(c.live) && exists(c.held) && exists(unknownA) && exists(unknownB) && JSON.stringify(out.removed.map((r) => r.name)) === JSON.stringify(['c-old', 'c-mid']), JSON.stringify(out));
  const cli = spawnSync(process.execPath, [SWEEP, '--root', capRoot, '--apply', '--cap-gib', '0.0001', '--cap-min-age-hours', '0'], { encoding: 'utf8' });
  check('cli: --apply with a small --cap-gib removes more, oldest first, exit 0; running, kept and unknown-owner folders stay', cli.status === 0 && !exists(c.young) && !exists(c.youngest) && exists(c.live) && exists(c.held) && exists(unknownA) && exists(unknownB) && /still over the cap/.test(cli.stdout), `${cli.stdout}${cli.stderr}`);
}
{
  // Directory order is not age order: a-young sorts first, z-old is the oldest. Apply goes oldest first and stops once the root fits.
  const mkOrd = (rootName) => {
    const r = path.join(BASE, rootName, SCRATCH_DIRNAME);
    fs.mkdirSync(r, { recursive: true });
    for (const [n, h] of [['a-young', 2], ['m-mid', 5], ['z-old', 10]]) {
      put(path.join(r, n, 'data.bin'), Buffer.alloc(MIB, 1));
      fs.writeFileSync(path.join(r, n, MARKER_FILE), JSON.stringify({ schema: 1, pid: deadPid, ...here, created: ago(h), keep_until: null }));
    }
    return r;
  };
  const o1 = mkOrd('ord1');
  const p1 = plan(o1, { capBytes: 1.5 * MIB, capMinAgeMs: 0 });
  const r1 = apply(p1);
  check('apply: deletes in the plan\'s oldest-first order (z-old before m-mid), not directory order, and leaves the youngest', JSON.stringify(r1.removed.map((r) => r.name)) === JSON.stringify(['z-old', 'm-mid']) && exists(path.join(o1, 'a-young')), JSON.stringify(r1));
  const o2 = mkOrd('ord2');
  const p2 = plan(o2, { capBytes: 1.5 * MIB, capMinAgeMs: 0 });
  fs.rmSync(path.join(o2, 'z-old'), { recursive: true });
  const r2 = apply(p2);
  check('apply: stops as soon as the cap is met: a folder gone since the plan counts as freed, so only m-mid goes', JSON.stringify(r2.removed.map((r) => r.name)) === JSON.stringify(['m-mid']) && exists(path.join(o2, 'a-young')), JSON.stringify(r2));
}

// round 2: the cap's age floor, copies that keep old mtimes, a cap judged by what is there now, a junction swapped in half way
{
  const r = path.join(BASE, 'volume', SCRATCH_DIRNAME);
  const reserved = ['system VOLUME information', '$Recycle.Bin', '_DevDrive-Check'];
  for (const name of [...reserved, 'denied', 'partial', 'expired']) put(path.join(r, name, 'inner', 'file'));
  const old = { newest: () => 0 };
  const before = plan(r, old);
  const summary = spawnSync(process.execPath, [SWEEP, '--root', r, '--json'], { encoding: 'utf8' });
  const json = JSON.parse(summary.stdout);
  check('sweep reports the count and names of reserved entries', json.skippedCount === 3 && reserved.every(n => json.skipped.some(e => e.name === n)));
  const read = fs.readdirSync;
  const attempted = [];
  try {
    fs.readdirSync = (dir, ...args) => {
      if (reserved.includes(path.basename(dir))) attempted.push(dir);
      if (dir === longPath(path.join(r, 'denied'))) throw Object.assign(new Error('denied'), { code: 'EPERM' });
      if (dir === longPath(path.join(r, 'partial', 'inner'))) throw Object.assign(new Error('denied'), { code: 'EACCES' });
      return read(dir, ...args);
    };
    const p = plan(r, old);
    check('volume folders are never entered or scheduled', !attempted.length && !before.removal.some(e => reserved.includes(e.name)));
    check('denied or incomplete trees are kept with a reason', ['denied', 'partial'].every(name => /EPERM|EACCES/.test(p.entries.find(e => e.name === name)?.keep)));
    const out = apply(before);
    check('apply rechecks access before deleting and still removes the readable sibling', out.removed.length === 1 && out.removed[0].name === 'expired' && out.failed.length === 0 && out.skipped.length === 2 && exists(path.join(r, 'partial', 'inner', 'file')));
  } finally {
    fs.readdirSync = read;
  }
}
{
  const fault = (method, target, code, run) => {
    const real = fs[method];
    try {
      fs[method] = (file, ...args) => {
        if (file === target) throw Object.assign(new Error('fixture fault'), { code });
        return real(file, ...args);
      };
      return run();
    } finally { fs[method] = real; }
  };
  const aged = { newest: () => 0 };
  for (const code of ['EIO', 'ENOENT']) {
    for (const method of ['lstatSync', 'readdirSync', 'realpathSync']) {
      const r = path.join(BASE, method + code, SCRATCH_DIRNAME);
      const dir = path.join(r, 'old');
      put(path.join(dir, 'data'));
      const p = plan(r, aged);
      let failed;
      try { fault(method, method === 'readdirSync' ? longPath(dir) : dir, code,
        () => method === 'realpathSync' ? apply(p) : plan(r, aged)); } catch (e) { failed = e.code; }
      check(`${method} ${code} fails closed`, failed === code && exists(dir));
    }
  }
  for (const code of ['EPERM', 'EACCES', 'EIO']) {
    const r = path.join(BASE, 'marker-' + code, SCRATCH_DIRNAME);
    const marker = path.join(r, 'owner', MARKER_FILE);
    put(marker, JSON.stringify({ pid: deadPid, ...here, created: ago(300) }));
    const before = plan(r, aged);
    for (const phase of ['plan', 'apply']) {
      let result, failed;
      try { result = fault('readFileSync', marker, code, () => phase === 'plan' ? plan(r, aged) : apply(before)); }
      catch (e) { failed = e.code; }
      const why = phase === 'plan' ? result?.entries[0].keep : result?.skipped[0]?.why;
      check(`${phase}: unreadable owner marker ${code} never permits removal`, exists(marker) &&
        (code === 'EIO' ? failed === code : why?.includes(code)));
    }
  }
  {
    // The marker turns unreadable only while the cap is measured: the folder stays and the failure is reported.
    const r = path.join(BASE, 'cap-marker', SCRATCH_DIRNAME);
    const marker = path.join(r, 'owner', MARKER_FILE);
    put(marker, JSON.stringify({ pid: deadPid, ...here, created: ago(5) }));
    put(path.join(r, 'owner', 'data'), Buffer.alloc(MIB, 1));
    const before = plan(r, { ...aged, capBytes: 1, capMinAgeMs: HOUR });
    const out = fault('readFileSync', marker, 'EPERM', () => apply(before));
    check('cap measurement reports an owner marker it cannot read and keeps the folder', before.entries[0].capCandidate && exists(marker) &&
      out.removed.length === 0 && out.skipped.length === 1 && out.skipped[0].name === 'owner' && out.skipped[0].why.includes('EPERM'), JSON.stringify(out));
  }
}
{
  const r = path.join(BASE, 'floor', SCRATCH_DIRNAME);
  put(path.join(r, 'a-minute-old', 'data.bin'), Buffer.alloc(MIB, 1));
  fs.writeFileSync(path.join(r, 'a-minute-old', MARKER_FILE), JSON.stringify({ schema: 1, pid: deadPid, ...here, created: ago(1 / 60), keep_until: null }));
  const p = plan(r, { capBytes: 0 });
  const out = apply(p);
  check('cap: a folder a minute old whose owner is gone (a shell that exited) is not removed for the cap, at the default age floor', !p.removal.length && out.removed.length === 0 && exists(path.join(r, 'a-minute-old')) && p.overCap, JSON.stringify(p.entries.map((e) => [e.name, e.remove, e.keep])));
  const low = plan(r, { capBytes: 0, capMinAgeMs: 0 });
  check('cap: ... and with the floor lowered on purpose the same folder is a candidate (the test can tell)', low.removal.length === 1);
}
{
  // A copy that keeps old modification times is still new: cp -a, tar, robocopy.
  const r = path.join(BASE, 'copied', SCRATCH_DIRNAME);
  const src = path.join(BASE, 'copy-src');
  put(path.join(src, 'sub', 'deep.txt'), 'x');
  put(path.join(src, 'top.txt'), 'x');
  const old = new Date(Date.now() - 30 * 24 * HOUR);
  for (const q of [path.join(src, 'sub', 'deep.txt'), path.join(src, 'top.txt'), path.join(src, 'sub'), src]) fs.utimesSync(q, old, old);
  fs.mkdirSync(r, { recursive: true });
  fs.cpSync(src, path.join(r, 'copied'), { recursive: true, preserveTimestamps: true });
  // tar and rsync set directory times last; cpSync on Linux leaves them at the time the children were made.
  for (const q of [path.join(r, 'copied', 'sub'), path.join(r, 'copied')]) fs.utimesSync(q, old, old);
  check('setup: the copy kept the old modification times', Math.abs(fs.statSync(path.join(r, 'copied', 'sub', 'deep.txt')).mtimeMs - old.getTime()) < 2000);
  const byMtime = plan(r, { capBytes: 1e12, ...MTIME });
  check('treeSize/plan: judged by mtime alone the copy looks 30 days idle (the failure this guards)', !!byMtime.entries[0].remove);
  const def = plan(r, { capBytes: 1e12 });
  const out = apply(def);
  check('plan/apply: a copy made a moment ago with old mtimes is kept (newest of mtime, ctime and birthtime)', !def.entries[0].remove && exists(path.join(r, 'copied')) && out.removed.length === 0 && newestChange(fs.statSync(path.join(r, 'copied'))) > Date.now() - 5 * 60_000, JSON.stringify(def.entries[0]));
  check('treeSize: reports the newest change in a tree, not the oldest mtime', treeSize(path.join(r, 'copied')).newestMs > Date.now() - 5 * 60_000);
}
{
  // The cap is judged by what the root holds when each folder is about to go.
  const r = path.join(BASE, 'shrunk', SCRATCH_DIRNAME);
  for (const [n, h] of [['s-a', 10], ['s-b', 8], ['s-c', 6]]) {
    put(path.join(r, n, 'data.bin'), Buffer.alloc(MIB, 1));
    fs.writeFileSync(path.join(r, n, MARKER_FILE), JSON.stringify({ schema: 1, pid: deadPid, ...here, created: ago(h), keep_until: null }));
  }
  const p = plan(r, { capBytes: 1.5 * MIB, capMinAgeMs: 0 });
  fs.writeFileSync(path.join(r, 's-b', 'data.bin'), 'tiny');
  const out = apply(p);
  check('apply: the cap is measured again before each removal: s-b shrank after the plan, so only s-a goes', JSON.stringify(p.removal.map((e) => e.name)) === JSON.stringify(['s-a', 's-b']) && JSON.stringify(out.removed.map((x) => x.name)) === JSON.stringify(['s-a']) && exists(path.join(r, 's-b')) && exists(path.join(r, 's-c')), JSON.stringify(out));
}
{
  // A junction swapped in after the first entry is gone: the next entry is not removed through it.
  const O = path.join(BASE, 'swap3-outside');
  for (const n of ['f1.txt', 'f2.txt', 'f3.txt']) put(path.join(O, n), 'outside');
  const tree = path.join(BASE, 'swap3');
  for (const n of ['f1.txt', 'f2.txt', 'f3.txt']) put(path.join(tree, n), 'inside');
  let swapped = false;
  let err = null;
  try {
    removeTree(tree, { beforeEntry: (e) => { if (!swapped && path.basename(e) === 'f2.txt') { swapped = true; fs.renameSync(tree, `${tree}.moved`); link(O, tree); } } });
  } catch (e) { err = e; }
  check('removeTree: a junction swapped in after the first entry went is noticed before the next unlink: nothing outside is removed', swapped && /changed while/.test(err?.message ?? '') && ['f1.txt', 'f2.txt', 'f3.txt'].every((n) => fs.readFileSync(path.join(O, n), 'utf8') === 'outside'), String(err));
  removeTree(tree);
  removeTree(`${tree}.moved`);
  check('removeTree: ... and the leftovers still go without touching the target', ['f1.txt', 'f2.txt', 'f3.txt'].every((n) => exists(path.join(O, n))));
}

{
  // A removal that fails with EBUSY/EPERM is retried for ~2 s: the parent may be swapped for a junction meanwhile, and
  // the retry must not unlink (or chmod) the same name through it.
  const orig = { unlink: fs.unlinkSync, chmod: fs.chmodSync };
  for (const code of ['EBUSY', 'EPERM']) {
    const O = path.join(BASE, `swap4-outside-${code}`);
    put(path.join(O, 'f1.txt'), 'outside');
    const tree = path.join(BASE, `swap4-${code}`);
    put(path.join(tree, 'f1.txt'), 'inside');
    let first = true;
    const chmods = [];
    fs.unlinkSync = (p) => {
      if (first && path.basename(String(p)) === 'f1.txt' && String(p).includes(`swap4-${code}`)) {
        first = false;
        fs.renameSync(tree, `${tree}.moved`);
        link(O, tree);
        throw Object.assign(new Error('busy'), { code });
      }
      return orig.unlink(p);
    };
    fs.chmodSync = (p, m) => { chmods.push(String(p)); return orig.chmod(p, m); };
    let err = null;
    try { removeTree(tree); } catch (e) { err = e; }
    finally { fs.unlinkSync = orig.unlink; fs.chmodSync = orig.chmod; }
    check(`removeTree: a ${code} retry after the parent was swapped for a junction re-checks it: the outside file is not unlinked${code === 'EPERM' ? ' or chmodded' : ''}`,
      !first && /changed while/.test(err?.message ?? '') && fs.readFileSync(path.join(O, 'f1.txt'), 'utf8') === 'outside' && chmods.length === 0, `${err} ${chmods}`);
    removeTree(tree);
    removeTree(`${tree}.moved`);
  }
}

// scratch.mjs: a marked folder for shell users
{
  const CLI = path.join(HERE, 'scratch.mjs');
  const run = (...a) => spawnSync(process.execPath, [CLI, ...a], { encoding: 'utf8', env: childEnv });
  const n = run('new', 'shell-job', '--owner-pid', String(deadPid), '--keep-until', '2h');
  const dir = n.stdout.trim();
  const m = dir && readMarker(dir);
  check('scratch.mjs new: prints only the folder, made under the root, with a valid marker for the given owner and keep_until', n.status === 0 && path.dirname(dir) === rootOfChild && m?.pid === deadPid && Date.parse(m.keep_until) > Date.now() + HOUR && !n.stderr, `${n.stdout}${n.stderr}`);
  check('scratch.mjs new: the folder outlives the command', exists(dir));
  const sw = plan(rootOfChild, { capBytes: 0 });
  check('scratch.mjs new: the sweeper keeps it (keep_until), even under cap pressure', !sw.entries.find((e) => e.name === path.basename(dir)).remove);
  const own = run('new', 'plain');
  const mine = readMarker(own.stdout.trim());
  check('scratch.mjs new: the owner defaults to the process that ran the command', mine?.pid === mine?.ppid && Number.isInteger(mine.pid) && Math.abs(Date.parse(mine.keep_until) - (Date.now() + 24 * HOUR)) < 5 * 60_000, JSON.stringify(mine));
  const outsideDir = path.join(BASE, 'cli-outside');
  put(path.join(outsideDir, 'f.txt'));
  const linkInRoot = path.join(rootOfChild, 'a-link');
  link(outsideDir, linkInRoot);
  const rmOut = run('rm', outsideDir);
  const rmLink = run('rm', linkInRoot);
  check('scratch.mjs rm: refuses a folder outside the root and a link in it, removing nothing', rmOut.status === 2 && rmLink.status === 2 && exists(path.join(outsideDir, 'f.txt')) && isLink(linkInRoot), `${rmOut.stderr}${rmLink.stderr}`);
  removeTree(linkInRoot);
  const rmOk = run('rm', dir);
  check('scratch.mjs rm: removes a folder directly under the root, and a second rm of it is fine', rmOk.status === 0 && !exists(dir) && run('rm', dir).status === 0);
  run('rm', own.stdout.trim());
  {
    // The shell of one tool call exits at once; its folder, a minute old, must not be cap-removed.
    const gonePid = spawnSync(process.execPath, ['-e', '']).pid;
    const n2 = run('new', 'short-lived', '--owner-pid', String(gonePid));
    const dir2 = n2.stdout.trim();
    const pl = plan(rootOfChild, { capBytes: 0 });
    const out2 = apply(pl);
    check('scratch.mjs new: a folder whose shell exited a second ago survives a sweep under full cap pressure (kept 24 h, and too young for the cap)', n2.status === 0 && exists(dir2) && !pl.removal.some((e) => e.name === path.basename(dir2)) && !out2.removed.some((x) => x.name === path.basename(dir2)), JSON.stringify(out2));
    run('rm', dir2);
  }
  {
    const cwdDir = path.join(BASE, 'rm-cwd');
    put(path.join(cwdDir, 'precious.txt'));
    const runIn = (cwd, ...a) => spawnSync(process.execPath, [CLI, ...a], { encoding: 'utf8', env: childEnv, cwd });
    const e1 = runIn(cwdDir, 'rm', '');
    const e2 = runIn(cwdDir, 'rm', '   ');
    const e3 = runIn(path.dirname(cwdDir), 'rm', 'rm-cwd');
    const e4 = runIn(cwdDir, 'rm', '--force', '');
    check('scratch.mjs rm: an empty (unset variable), blank or relative argument is refused and the working folder is left whole, --force or not', [e1, e2, e3, e4].every((x) => x.status === 2) && exists(path.join(cwdDir, 'precious.txt')), [e1, e2, e3, e4].map((x) => x.stderr).join('|'));
    const owner = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
    const mine = run('new', 'owned-by-other', '--owner-pid', String(owner.pid)).stdout.trim();
    const refused = run('rm', mine);
    check('scratch.mjs rm: refuses a folder whose owner is a running process, and says whose', refused.status === 2 && exists(mine) && /running process/.test(refused.stderr), refused.stderr);
    const outsideForce = run('rm', '--force', outsideDir);
    check('scratch.mjs rm --force: still refuses a folder outside the root', outsideForce.status === 2 && exists(path.join(outsideDir, 'f.txt')));
    const forced = run('rm', '--force', mine);
    check('scratch.mjs rm --force: removes it anyway', forced.status === 0 && !exists(mine), forced.stderr);
    owner.kill();
  }
  {
    // A folder another run keeps (keep_until in the future) is not removed by a different thread or by a plain shell.
    const runAs = (thread, ...a) => spawnSync(process.execPath, [CLI, ...a], { encoding: 'utf8', env: { ...childEnv, T3CODE_THREAD_ID: thread } });
    const gonePid2 = spawnSync(process.execPath, ['-e', '']).pid;
    const kept = runAs('thread-A', 'new', 'held', '--owner-pid', String(gonePid2)).stdout.trim();
    const mk = readMarker(kept);
    const other = runAs('thread-B', 'rm', kept);
    const plain = runAs('', 'rm', kept);
    check('scratch.mjs rm: refuses a folder whose keep_until is in the future when it was made by another thread, or by none, and says so', other.status === 2 && plain.status === 2 && exists(kept) && /kept until/.test(other.stderr) && mk?.thread === 'thread-A', `${other.stderr}${plain.stderr}`);
    const same = runAs('thread-A', 'rm', kept);
    check('scratch.mjs rm: the thread that made it can remove it, keep_until or not', same.status === 0 && !exists(kept), same.stderr);
    const kept2 = runAs('thread-A', 'new', 'held2', '--owner-pid', String(gonePid2)).stdout.trim();
    const forced2 = runAs('thread-B', 'rm', '--force', kept2);
    check('scratch.mjs rm --force: removes another thread\'s kept folder', forced2.status === 0 && !exists(kept2), forced2.stderr);
    const lapsed = runAs('thread-A', 'new', 'lapsed', '--owner-pid', String(gonePid2), '--keep-until', '2000-01-01T00:00:00Z').stdout.trim();
    check('scratch.mjs rm: a keep_until in the past does not protect the folder from another thread', runAs('thread-B', 'rm', lapsed).status === 0 && !exists(lapsed));
  }
  check('scratch.mjs: usage errors exit 2 (no label, two labels, bad owner pid, bad date, unknown command)', [['new'], ['new', 'a', 'b'], ['new', 'a', '--owner-pid', 'x'], ['new', 'a', '--keep-until', 'soon'], ['frobnicate']].every((a) => run(...a).status === 2));
  check('scratch.mjs root: prints the root', run('root').stdout.trim() === rootOfChild);
}

// root guards and options
{
  const run = (...a) => spawnSync(process.execPath, [SWEEP, ...a], { encoding: 'utf8' });
  const wrongName = path.join(BASE, 'not-scratch');
  fs.mkdirSync(wrongName);
  put(path.join(wrongName, 'x', 'f'));
  const w = run('--root', wrongName, '--apply');
  check('cli: refuses a root not named dodd-scratch (exit 2), removes nothing', w.status === 2 && /named dodd-scratch/.test(w.stderr) && exists(path.join(wrongName, 'x', 'f')), w.stderr);
  const linkParent = path.join(BASE, 'lp');
  fs.mkdirSync(linkParent);
  const linkedRoot = path.join(linkParent, SCRATCH_DIRNAME);
  const realRoot = path.join(BASE, 'real-scratch-target');
  put(path.join(realRoot, 'victim', MARKER_FILE), JSON.stringify({ pid: deadPid, ...here, created: ago(100) }));
  link(realRoot, linkedRoot);
  const l = run('--root', linkedRoot, '--apply');
  check('cli: refuses a dodd-scratch that is a link (exit 2), removes nothing', l.status === 2 && /not a plain folder/.test(l.stderr) && exists(path.join(realRoot, 'victim')), l.stderr);
  const missing = run('--root', path.join(BASE, 'nothing-here', SCRATCH_DIRNAME));
  check('cli: a missing root is nothing to do (exit 0)', missing.status === 0 && /does not exist/.test(missing.stdout), missing.stdout);
  check('cli: --apply with --dry-run is a usage error', run('--apply', '--dry-run', '--root', sweepRoot).status === 2);
  check('cli: an unknown option is a usage error', run('--wat').status === 2);
  check('cli: a negative cap is a usage error', run('--cap-gib', '-1', '--root', sweepRoot).status === 2);
  const df = run('--help');
  check('cli: --help prints the usage', df.status === 0 && /scratch-sweep\.mjs \[--dry-run \| --apply\]/.test(df.stdout));
}
{
  // decide() on its own, with a pinned clock.
  const now = Date.parse('2026-12-18T12:00:00Z');
  const base = { kind: 'dir', createdMs: now - 25 * HOUR, marker: { pid: deadPid, ...here, created: ago(25), keep_until: null } };
  const cfg = { now, maxAgeMs: 24 * HOUR, foreignAgeMs: 168 * HOUR, here };
  check('decide: 25 h old, owner gone: remove', !!decide(base, cfg).remove);
  check('decide: 23 h old, owner gone: only the cap may remove it, and only when it may take folders that young', decide({ ...base, createdMs: now - 23 * HOUR }, { ...cfg, capMinAgeMs: 0 }).capCandidate === true);
  check('decide: by default the cap never takes a folder younger than max-age, whatever its owner state', (() => { const d1 = decide({ ...base, createdMs: now - 23 * HOUR }, cfg); return !d1.capCandidate && !d1.remove && !!d1.keep; })());
  check('decide: a folder inside a different WSL distro is not judged by pid', /not checkable/.test(decide({ ...base, marker: { ...base.marker, wsl: 'Other' }, createdMs: now - 30 * HOUR }, { ...cfg, here: { ...here, wsl: null } }).keep ?? ''));
}

alive.kill();
console.log(`scratch selftest: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
