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
import { MARKER_FILE, SCRATCH_DIRNAME, createScratch, ensureRoot, isPidAlive, longPath, readMarker, removeTree, scratchRoot, treeSize } from './lib/scratch.mjs';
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
const s = createScratch('selftest label!', opts);
fs.mkdirSync(path.join(s.dir, 'deep', 'er'), { recursive: true });
fs.writeFileSync(path.join(s.dir, 'deep', 'er', 'work.txt'), 'x');
fs.writeFileSync(path.join(s.dir, 'work.txt'), 'x');
const ro = path.join(s.dir, 'readonly.txt'); fs.writeFileSync(ro, 'x'); fs.chmodSync(ro, 0o444);
console.log('DIR ' + s.dir);
if (mode === 'exit') process.exit(3);
if (mode === 'throw') throw new Error('boom');
if (mode === 'reject') Promise.reject(new Error('boom'));
if (mode === 'signal') process.emit('SIGTERM', 'SIGTERM');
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
  check('scratchRoot: <tmp>/dodd-scratch', scratchRoot('/x/tmp') === path.join('/x/tmp', 'dodd-scratch'));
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
};
fs.writeFileSync(path.join(d.garbled, MARKER_FILE), '{not json');
// An idle top folder with a file changed a moment ago deep inside: still in use.
put(path.join(d.bareBusy, 'deep', 'er', 'fresh.txt'));
ageDir(d.bareBusy, 72);
ageDir(d.bare, 72);
ageDir(d.garbled, 72);
// A folder with a link to the outside inside it, and a link and a file directly in the root.
const withLink = entry('r-with-link');
link(outsideForLinks, path.join(withLink, 'escape'));
const rootLink = path.join(sweepRoot, 'r-root-link');
link(outsideForLinks, rootLink);
fs.writeFileSync(path.join(sweepRoot, 'stray.txt'), 'x');

const names = (p, f) => p.entries.filter(f).map((e) => e.name).sort();
{
  const p = plan(sweepRoot, { capBytes: 1e12 });
  const gone = names(p, (e) => e.remove);
  check('plan: removes exactly the expired ones (owner gone and old, keep_until past, no marker and old, foreign and over 7 days)',
    JSON.stringify(gone) === JSON.stringify(['r-bare-old', 'r-expired', 'r-foreign-old', 'r-garbled', 'r-keep-past', 'r-with-link'].sort()), gone.join(','));
  const by = (n) => p.entries.find((e) => e.name === n);
  check('plan: a running owner is kept whatever its age', by('r-live').keep === `owner ${alive.pid} is running`, by('r-live').keep);
  check('plan: keep_until in the future keeps it', /^kept until/.test(by('r-keep-future').keep));
  check('plan: a recent folder whose owner is gone is kept (no cap pressure)', /recent/.test(by('r-recent').keep) && !by('r-recent').remove);
  check('plan: another platform\'s pid is not judged, until 7 days', /not checkable/.test(by('r-foreign-young').keep));
  check('plan: a young folder with no marker is kept', !!by('r-bare-new').keep);
  check('plan: a markerless folder with a recent change deep inside is kept although its top folder is old', !!by('r-bare-busy').keep && !by('r-bare-busy').remove, JSON.stringify(by('r-bare-busy')));
  check('plan: a link and a file in the root are left alone', /link/.test(by('r-root-link').keep) && /not a folder/.test(by('stray.txt').keep));
  check('plan: reasons are readable', /owner gone/.test(by('r-expired').remove) && /keep_until passed/.test(by('r-keep-past').remove) && /no owner marker/.test(by('r-bare-old').remove));
  // dry-run: the plan changes nothing
  check('plan: removes nothing by itself', Object.values(d).every(exists));
}
{
  // The default CLI run is a dry run.
  const r = spawnSync(process.execPath, [SWEEP, '--root', sweepRoot], { encoding: 'utf8' });
  check('cli: no flag is a dry run: lists what it would remove, removes nothing', r.status === 0 && /would remove/.test(r.stdout) && /run with --apply/.test(r.stdout) && Object.values(d).every(exists), `${r.stdout}${r.stderr}`);
  const j = spawnSync(process.execPath, [SWEEP, '--root', sweepRoot, '--dry-run', '--json'], { encoding: 'utf8' });
  check('cli: --json lists every entry with an action', (() => { try { const o = JSON.parse(j.stdout); return o.applied === false && o.entries.length === 14 && o.entries.every((e) => e.action && e.why); } catch { return false; } })(), j.stdout.slice(0, 300));
}
{
  // TOCTOU: the owner of a planned folder starts a run before --apply.
  const p = plan(sweepRoot, { capBytes: 1e12 });
  const mk = path.join(d.expired, MARKER_FILE);
  fs.writeFileSync(mk, JSON.stringify({ ...readMarker(d.expired), pid: alive.pid }));
  const out = apply(p);
  check('apply: looks again before removing: an owner that came back keeps its folder', exists(d.expired) && out.skipped.some((s) => s.name === 'r-expired'), JSON.stringify(out.skipped));
  check('apply: removes the rest', !exists(d.keepPast) && !exists(d.bare) && !exists(d.foreignOld) && !exists(d.garbled) && out.failed.length === 0, JSON.stringify(out));
  check('apply: a link inside a removed folder is removed as a link; its target survives', !exists(withLink) && fs.readFileSync(path.join(outsideForLinks, 'precious.txt'), 'utf8') === 'keep me');
  check('apply: kept ones stay (running owner, keep_until, recent, young foreign, no-marker young, root link, stray file)',
    [d.live, d.keepFuture, d.recent, d.foreignYoung, d.bareNew, d.bareBusy, rootLink, path.join(sweepRoot, 'stray.txt')].every(exists) && isLink(rootLink));
  check('apply: nothing outside the root changed', fs.readFileSync(path.join(outsideForLinks, 'precious.txt'), 'utf8') === 'keep me' && exists(BASE));
}
{
  // The owner dies: the next sweep takes the folder; killing it is what frees it, not its age.
  // Wait for the exit event: on Linux a killed child stays a zombie (and 'alive' to kill(pid, 0)) until node reaps it.
  const gone = new Promise((resolve) => alive.once('exit', resolve));
  alive.kill();
  await gone;
  const p = plan(sweepRoot, { capBytes: 1e12 });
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
  const p = plan(capRoot, { capBytes: 4.5 * MIB });
  // total 6 MiB + markers; cap 4.5 MiB: two oldest removable (old, mid) are enough to get under.
  check('cap: removes the oldest folders whose owner is gone, until it fits', JSON.stringify(names(p, (e) => e.remove)) === JSON.stringify(['c-mid', 'c-old']), names(p, (e) => e.remove).join(','));
  check('cap: never plans a running owner or a keep_until folder', !p.entries.find((e) => e.name === 'c-live-oldest').remove && !p.entries.find((e) => e.name === 'c-held-older').remove);
  check('cap: reports the size after the sweep', p.bytesAfter <= 4.5 * MIB + 2000 && !p.overCap, `${p.bytesAfter}`);
  const tight = plan(capRoot, { capBytes: 0.5 * MIB });
  check('cap: protected folders can leave it over the cap, and it says so', tight.overCap && JSON.stringify(names(tight, (e) => e.remove)) === JSON.stringify(['c-mid', 'c-old', 'c-young', 'c-youngest'].sort()), names(tight, (e) => e.remove).join(','));
  const out = apply(p);
  check('cap: --apply removes only the planned two', !exists(c.old) && !exists(c.mid) && exists(c.young) && exists(c.youngest) && exists(c.live) && exists(c.held) && out.removed.length === 2, JSON.stringify(out));
  const cli = spawnSync(process.execPath, [SWEEP, '--root', capRoot, '--apply', '--cap-gib', '0.0001'], { encoding: 'utf8' });
  check('cli: --apply with a small --cap-gib removes more, oldest first, exit 0', cli.status === 0 && !exists(c.young) && exists(c.live) && exists(c.held) && /still over the cap/.test(cli.stdout), `${cli.stdout}${cli.stderr}`);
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
  check('decide: 23 h old, owner gone: only the cap may remove it', decide({ ...base, createdMs: now - 23 * HOUR }, cfg).capCandidate === true);
  check('decide: a pid that is not a number counts as no owner', !!decide({ ...base, marker: { pid: 'x' } }, cfg).remove);
  check('decide: a folder inside a different WSL distro is not judged by pid', /not checkable/.test(decide({ ...base, marker: { ...base.marker, wsl: 'Other' }, createdMs: now - 30 * HOUR }, { ...cfg, here: { ...here, wsl: null } }).keep ?? ''));
}

alive.kill();
console.log(`scratch selftest: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
