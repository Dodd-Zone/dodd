#!/usr/bin/env node
// Sweep the scratch root (<os temp>/dodd-scratch, ops/scripts/lib/scratch.mjs) of folders no
// run owns any more, then hold it under a size cap. It touches nothing outside that root.
//
//   node ops/scripts/scratch-sweep.mjs [--dry-run | --apply] [--cap-gib 20] [--max-age-hours 24]
//        [--cap-min-age-hours <n>] [--root <folder named dodd-scratch>] [--json]
//
// Dry run is the default: it prints what --apply would remove and why, and removes nothing.
// Volume metadata and trees that cannot be fully inspected are kept and excluded from the cap.
//
// A folder directly under the root with a valid owner marker (lib/scratch.mjs) is removed when
//   1. its owner is gone (the marker's pid is not running, on the platform that wrote it) and
//      it is older than --max-age-hours, or its keep_until has passed; or
//   2. the root is still over --cap-gib afterwards: the oldest such folders whose owner is gone
//      go first, and it stops the moment the root fits (the size is measured again before each
//      removal). The cap never takes a folder younger than --cap-min-age-hours, which defaults to
//      --max-age-hours: a folder made a minute ago by a shell that has already exited is not
//      surplus; at the default the cap therefore only ever sees folders the age rule already took.
// It is never removed while its owner runs, while keep_until is in the future (the cap
// respects both, so the root can stay over the cap), or when the marker comes from another
// platform (a Windows pid says nothing on WSL) and it is younger than 7 days.
// A folder with no valid marker (missing, a non-numeric pid or bad times) has an unknown
// owner: it may be a live run's folder, written a moment ago. It counts toward the cap but is never
// removed for it, and goes only when nothing anywhere inside it has changed for 7 days. "Changed" is the
// newest of mtime, ctime and birthtime of anything inside, so a copy that keeps old modification times
// (cp -a, tar, robocopy) still counts as new.
// Links, files and anything that is not a folder are left alone, and no link is ever followed: a symlink
// or junction inside a scratch folder is removed as a link, never entered, and a folder that turns into
// a link while it is being removed is left alone.
//
// The `scratch-sweep` job (modules/updates) runs it with --apply; it ships disabled.
// Exit 0 when done, 1 when a removal failed, 2 on a usage error or an unsafe root.

import fs from 'node:fs';
import path from 'node:path';
import { isVolumeFolder, isAccessDenied } from '../../packages/core-lib/src/volume-folders.mjs';
import { isMainModule } from '../../packages/core-lib/src/is-main.mjs';
import { SCRATCH_DIRNAME, isPidAlive, newestChange, ownerPlatform, readMarker, removeTree, scratchRoot, treeSize } from './lib/scratch.mjs';

const HOUR = 3_600_000;
const GIB = 1024 ** 3;
export const DEFAULTS = { capGib: 20, maxAgeHours: 24, foreignAgeHours: 168, unknownAgeHours: 168 };

const ms = (v) => { const t = Date.parse(v); return Number.isFinite(t) ? t : null; };

/**
 * Inspect one entry of the root without following it; sizes only for real folders. `marker` is a valid
 * owner marker or null (missing or not valid: the owner is then unknown). `newestMs` is the
 * newest change anywhere in the tree.
 */
function inspect(root, name, newest = newestChange) {
  const dir = path.join(root, name);
  const skip = (why) => ({ name, dir, kind: 'skipped', keep: why });
  if (isVolumeFolder(name)) return skip('reserved volume folder');
  try {
    const st = fs.lstatSync(dir);
    if (st.isSymbolicLink()) return { name, dir, kind: 'link' };
    if (!st.isDirectory()) return { name, dir, kind: 'file' };
    const marker = readMarker(dir);
    const { bytes, files, newestMs: inner } = treeSize(dir, newest);
    const newestMs = Math.max(newest(st), inner);
    return { name, dir, kind: 'dir', marker, bytes, files, newestMs, createdMs: ms(marker?.created) ?? newestMs };
  } catch (err) {
    if (!isAccessDenied(err)) throw err;
    return skip(`incomplete inspection: ${err.code}`);
  }
}

/**
 * What to do with one folder: `{ keep: reason }`, `{ remove: reason }` (expired), or
 * `{ keep, capCandidate: true }`: owner gone but still recent, so only the size cap may remove it.
 *
 * Unknown ownership (no valid marker) is never a reason to delete soon: such a folder may be a live run's,
 * written a moment ago by a tool that does not know the marker. It goes only when nothing in it has changed
 * for `unknownAgeMs` (7 days), and never for the cap.
 */
export function decide(entry, { now, maxAgeMs, foreignAgeMs, unknownAgeMs = DEFAULTS.unknownAgeHours * HOUR, capMinAgeMs = maxAgeMs, here = ownerPlatform() }) {
  if (entry.kind === 'skipped') return { keep: entry.keep };
  if (entry.kind !== 'dir') return { keep: entry.kind === 'link' ? 'link, left alone' : 'not a folder, left alone' };
  const m = entry.marker;
  if (!m) {
    const idle = now - entry.newestMs;
    if (idle >= unknownAgeMs) return { remove: `no valid owner marker, nothing changed for ${Math.floor(idle / (24 * HOUR))} days` };
    return { keep: 'no valid owner marker (owner unknown), changed in the last 7 days' };
  }
  const keepUntil = ms(m.keep_until);
  if (keepUntil != null && keepUntil > now) return { keep: `kept until ${m.keep_until}` };
  const age = now - entry.createdMs;
  const expired = age >= maxAgeMs || (keepUntil != null && keepUntil <= now);
  const same = m.platform === here.platform && (m.wsl ?? null) === (here.wsl ?? null);
  if (!same) {
    if (age < foreignAgeMs) return { keep: `owner ${m.pid} is on ${m.wsl ? `WSL ${m.wsl}` : m.platform}, not checkable here` };
  } else if (isPidAlive(m.pid)) return { keep: `owner ${m.pid} is running` };
  if (expired) return { remove: keepUntil != null && keepUntil <= now ? 'keep_until passed' : `owner gone, ${Math.floor(age / HOUR)} h old` };
  if (age >= capMinAgeMs) return { capCandidate: true, keep: 'recent, owner gone' };
  return { keep: 'recent, owner gone, too young for the cap' };
}

/**
 * Build the plan: inspect the root, apply the age rule, then the cap oldest-first. Entries come in readdir
 * order; `removal` lists what would go, in the order it goes: the expired ones oldest first, then the cap's.
 */
export function plan(root, { capBytes = DEFAULTS.capGib * GIB, maxAgeMs = DEFAULTS.maxAgeHours * HOUR, foreignAgeMs = DEFAULTS.foreignAgeHours * HOUR, unknownAgeMs = DEFAULTS.unknownAgeHours * HOUR, capMinAgeMs = maxAgeMs, newest = newestChange, now = Date.now() } = {}) {
  const entries = [];
  for (const name of fs.readdirSync(root)) {
    const e = inspect(root, name, newest);
    if (e) entries.push({ ...e, ...decide(e, { now, maxAgeMs, foreignAgeMs, unknownAgeMs, capMinAgeMs }) });
  }
  const byAge = (a, b) => a.createdMs - b.createdMs;
  const total = (list) => list.reduce((n, e) => n + (e.bytes ?? 0), 0);
  const before = total(entries);
  const expired = entries.filter((e) => e.remove).sort(byAge);
  let left = before - total(expired);
  // Over the cap: the oldest folders with a valid marker whose owner is gone, never a running owner,
  // a keep_until, a foreign owner or a folder of unknown ownership.
  const cap = [];
  for (const e of entries.filter((x) => x.capCandidate).sort(byAge)) {
    if (left <= capBytes) break;
    e.remove = `over the cap, ${(e.bytes / GIB).toFixed(2)} GiB, oldest first`;
    e.byCap = true;
    delete e.keep;
    left -= e.bytes;
    cap.push(e);
  }
  return { root, entries, removal: [...expired, ...cap], maxAgeMs, foreignAgeMs, unknownAgeMs, capMinAgeMs, newest, bytesBefore: before, bytesAfter: left, capBytes, overCap: left > capBytes, now };
}

/**
 * Remove what the plan says, in the plan's order, checking each folder again right before. Expired folders
 * first (oldest first); then, only while the root is still over the cap, the cap's candidates oldest first,
 * stopping the moment it fits, judged by what the root holds now (a folder that shrank since the plan counts as it is). A folder whose owner came back, that turned into a link or whose marker
 * changed is skipped with the reason.
 */
export function apply(p) {
  const out = { removed: [], failed: [], skipped: [] };
  const rootReal = fs.realpathSync(p.root);
  const fresh = (e) => {
    const f = inspect(p.root, e.name, p.newest);
    if (f.kind !== 'dir') { out.skipped.push({ name: e.name, why: f.keep ?? f.kind }); return null; }
    let real;
    try { real = fs.realpathSync(f.dir); } catch (err) {
      if (!isAccessDenied(err)) throw err;
      out.skipped.push({ name: e.name, why: `cannot resolve: ${err.code}` });
      return null;
    }
    if (path.dirname(real) !== rootReal) { out.skipped.push({ name: e.name, why: 'resolves outside the root' }); return null; }
    return f;
  };
  const take = (e, f) => {
    try { removeTree(f.dir); out.removed.push({ name: e.name, bytes: e.bytes, files: e.files, why: e.remove }); } catch (err) { out.failed.push({ name: e.name, error: err.message }); }
  };
  const again = (f) => decide(f, { now: Date.now(), maxAgeMs: p.maxAgeMs, foreignAgeMs: p.foreignAgeMs, unknownAgeMs: p.unknownAgeMs, capMinAgeMs: p.capMinAgeMs });
  // 1. the expired ones, oldest first. What still protects a folder (a running owner, keep_until, a foreign or unknown owner) wins over the plan.
  for (const e of p.entries.filter((x) => x.remove && !x.byCap).sort((a, b) => a.createdMs - b.createdMs)) {
    const f = fresh(e);
    if (!f) continue;
    const d = again(f);
    if (!d.remove) { out.skipped.push({ name: e.name, why: d.keep }); continue; }
    take(e, f);
  }
  // 2. the cap, oldest first, while it is still exceeded; every candidate of the plan stays eligible, so a skipped one is made up for.
  for (const e of p.entries.filter((x) => x.capCandidate).sort((a, b) => a.createdMs - b.createdMs)) {
    const names = fs.readdirSync(p.root);
    // An entry that cannot be inspected counts as no bytes; it is reported, never removed.
    const usage = names.reduce((n, name) => {
      const m = inspect(p.root, name, p.newest);
      if (m.kind === 'skipped' && m.keep.startsWith('incomplete') && !out.skipped.some((x) => x.name === name)
        && !p.entries.some((x) => x.name === name && x.keep === m.keep)) out.skipped.push({ name, why: m.keep });
      return n + (m.bytes ?? 0);
    }, 0);
    if (usage <= p.capBytes) break;
    if (!names.includes(e.name)) continue; // already gone before this measurement
    const f = fresh(e);
    if (!f) continue;
    const d = again(f);
    if (!d.capCandidate) { out.skipped.push({ name: e.name, why: d.keep ?? d.remove }); continue; }
    take(e, f);
  }
  return out;
}

const gib = (b) => `${(b / GIB).toFixed(2)} GiB`;

function parseArgs(argv) {
  const o = { apply: false, json: false, root: scratchRoot(), capGib: DEFAULTS.capGib, maxAgeHours: DEFAULTS.maxAgeHours, capMinAgeHours: null };
  const num = (flag, v) => { const n = Number(v); if (!Number.isFinite(n) || n < 0) throw new Error(`${flag} needs a number of at least 0`); return n; };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--apply') o.apply = true;
    else if (a === '--dry-run') o.dryRun = true;
    else if (a === '--json') o.json = true;
    else if (a === '--root') o.root = path.resolve(argv[++i] ?? '');
    else if (a === '--cap-gib') o.capGib = num(a, argv[++i]);
    else if (a === '--max-age-hours') o.maxAgeHours = num(a, argv[++i]);
    else if (a === '--cap-min-age-hours') o.capMinAgeHours = num(a, argv[++i]);
    else if (a === '-h' || a === '--help') o.help = true;
    else throw new Error(`unknown option ${a}`);
  }
  if (o.apply && o.dryRun) throw new Error('--apply and --dry-run exclude each other');
  return o;
}

/** The root must be a plain folder named dodd-scratch that this account owns. */
function checkRoot(root) {
  if (path.basename(root).toLowerCase() !== SCRATCH_DIRNAME) throw new Error(`the root must be a folder named ${SCRATCH_DIRNAME}: ${root}`);
  let st;
  try { st = fs.lstatSync(root); } catch (e) { if (e.code === 'ENOENT') return false; throw e; }
  if (st.isSymbolicLink() || !st.isDirectory()) throw new Error(`${root} is not a plain folder (a link or a file): refusing to sweep it`);
  if (typeof process.getuid === 'function' && st.uid !== process.getuid()) throw new Error(`${root} belongs to another user: refusing to sweep it`);
  return true;
}

export function main(argv = process.argv.slice(2)) {
  let o;
  try { o = parseArgs(argv); } catch (e) { console.error(`scratch-sweep: ${e.message}`); return 2; }
  if (o.help) { console.log(fs.readFileSync(new URL(import.meta.url), 'utf8').split('\n').filter((l) => l.startsWith('//')).map((l) => l.slice(3)).join('\n')); return 0; }
  try {
    if (!checkRoot(o.root)) { console.log(o.json ? JSON.stringify({ root: o.root, entries: [] }) : `scratch-sweep: ${o.root} does not exist, nothing to do`); return 0; }
  } catch (e) { console.error(`scratch-sweep: ${e.message}`); return 2; }
  const p = plan(o.root, { capBytes: o.capGib * GIB, maxAgeMs: o.maxAgeHours * HOUR, capMinAgeMs: (o.capMinAgeHours ?? o.maxAgeHours) * HOUR });
  const done = o.apply ? apply(p) : null;
  const skipped = [...p.entries.filter(e => e.kind === 'skipped').map(e => ({ name: e.name, why: e.keep })), ...(done?.skipped ?? [])];
  if (o.json) {
    console.log(JSON.stringify({ root: p.root, applied: o.apply, skipped, skippedCount: skipped.length, capGib: o.capGib, bytesBefore: p.bytesBefore, bytesAfter: p.bytesAfter, overCap: p.overCap,
      order: p.removal.map((e) => e.name), entries: p.entries.map(({ name, kind, bytes, files, remove, keep }) => ({ name, kind, bytes, files, action: remove ? 'remove' : 'keep', why: remove ?? keep })), ...(done && { result: done }) }, null, 2));
  } else {
    console.log(`scratch-sweep ${o.apply ? '--apply' : '--dry-run'}: ${p.root}, ${p.entries.length} entries, ${gib(p.bytesBefore)}, cap ${o.capGib} GiB`);
    if (skipped.length) console.log(`skipped ${skipped.length}: ${skipped.map(s => s.name).join(', ')}`);
    // What goes, in the order it goes, then the rest.
    for (const e of [...p.removal, ...p.entries.filter((x) => !x.remove)]) console.log(`  ${e.remove ? (o.apply ? 'remove' : 'would remove') : 'keep'}  ${e.name}  ${e.bytes != null ? gib(e.bytes) : '-'}  ${e.remove ?? e.keep}`);
    if (done) {
      for (const s of done.skipped) console.log(`  skipped ${s.name}: ${s.why}`);
      for (const f of done.failed) console.log(`  FAILED ${f.name}: ${f.error}`);
      console.log(`removed ${done.removed.length} folders, ${gib(done.removed.reduce((n, r) => n + (r.bytes ?? 0), 0))}; ${done.failed.length} failed`);
    } else {
      const would = p.entries.filter((e) => e.remove);
      console.log(`would remove ${would.length} folders, ${gib(would.reduce((n, e) => n + (e.bytes ?? 0), 0))}; run with --apply to do it`);
    }
    if (p.overCap) console.log(`still over the cap after the sweep (${gib(p.bytesAfter)}): the rest belongs to running owners or is kept until a set time`);
  }
  return done?.failed.length ? 1 : 0;
}

if (isMainModule(import.meta.url)) process.exit(main());
