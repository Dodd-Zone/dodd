#!/usr/bin/env node
// Sweep the scratch root (<os temp>/dodd-scratch, ops/scripts/lib/scratch.mjs) of folders no
// run owns any more, then hold it under a size cap. It touches nothing outside that root.
//
//   node ops/scripts/scratch-sweep.mjs [--dry-run | --apply] [--cap-gib 20] [--max-age-hours 24]
//        [--root <folder named dodd-scratch>] [--json]
//
// Dry run is the default: it prints what --apply would remove and why, and removes nothing.
//
// A folder directly under the root is removed when
//   1. its owner is gone (the marker's pid is not running, on the platform that wrote it) and
//      it is older than --max-age-hours, or its keep_until has passed; or
//   2. the root is still over --cap-gib afterwards: the oldest folders whose owner is gone go
//      first until it fits.
// It is never removed while its owner runs, while keep_until is in the future (the cap
// respects both, so it can stay over the cap), or when the marker comes from another
// platform (a Windows pid says nothing on WSL) and it is younger than 7 days. A folder with
// no readable marker has no owner and is judged by the newest change anywhere inside it. Links, files and anything
// that is not a folder are left alone, and no link is ever followed: a symlink or junction
// inside a scratch folder is removed as a link, never entered.
//
// The `scratch-sweep` job (modules/updates) runs it with --apply; it ships disabled.
// Exit 0 when done, 1 when a removal failed, 2 on a usage error or an unsafe root.

import fs from 'node:fs';
import path from 'node:path';
import { isMainModule } from '../../packages/core-lib/src/is-main.mjs';
import { SCRATCH_DIRNAME, isPidAlive, ownerPlatform, readMarker, removeTree, scratchRoot, treeSize } from './lib/scratch.mjs';

const HOUR = 3_600_000;
const GIB = 1024 ** 3;
export const DEFAULTS = { capGib: 20, maxAgeHours: 24, foreignAgeHours: 168 };

const ms = (v) => { const t = Date.parse(v); return Number.isFinite(t) ? t : null; };

/** Inspect one entry of the root without following it; sizes only for real folders. */
function inspect(root, name) {
  const dir = path.join(root, name);
  let st;
  try { st = fs.lstatSync(dir); } catch { return null; }
  if (st.isSymbolicLink()) return { name, dir, kind: 'link' };
  if (!st.isDirectory()) return { name, dir, kind: 'file' };
  const marker = readMarker(dir);
  const { bytes, files, newestMs } = treeSize(dir);
  // No readable marker, no owner and no creation time: the newest change anywhere in the tree is its age,
  // so a checkout still being worked on deep down is not taken for idle.
  return { name, dir, kind: 'dir', marker, bytes, files, createdMs: ms(marker?.created) ?? Math.max(st.mtimeMs, newestMs) };
}

/**
 * What to do with one folder: `{ keep: reason }`, `{ remove: reason }` (expired), or
 * `{ keep, capCandidate: true }`: owner gone but still recent, so only the size cap may remove it.
 */
export function decide(entry, { now, maxAgeMs, foreignAgeMs, here = ownerPlatform() }) {
  if (entry.kind !== 'dir') return { keep: entry.kind === 'link' ? 'link, left alone' : 'not a folder, left alone' };
  const m = entry.marker;
  const keepUntil = ms(m?.keep_until);
  if (keepUntil != null && keepUntil > now) return { keep: `kept until ${m.keep_until}` };
  const age = now - entry.createdMs;
  const expired = age >= maxAgeMs || (keepUntil != null && keepUntil <= now);
  if (Number.isInteger(m?.pid) && m.pid > 0) {
    const same = m.platform === here.platform && (m.wsl ?? null) === (here.wsl ?? null);
    if (!same) {
      if (age < foreignAgeMs) return { keep: `owner ${m.pid} is on ${m.wsl ? `WSL ${m.wsl}` : m.platform}, not checkable here` };
    } else if (isPidAlive(m.pid)) return { keep: `owner ${m.pid} is running` };
  }
  if (expired) return { remove: m ? (keepUntil != null && keepUntil <= now ? 'keep_until passed' : `owner gone, ${Math.floor(age / HOUR)} h old`) : `no owner marker, ${Math.floor(age / HOUR)} h old` };
  return { capCandidate: true, keep: 'recent, owner gone' };
}

/** Build the plan: inspect the root, apply the age rule, then the cap oldest-first. */
export function plan(root, { capBytes = DEFAULTS.capGib * GIB, maxAgeMs = DEFAULTS.maxAgeHours * HOUR, foreignAgeMs = DEFAULTS.foreignAgeHours * HOUR, now = Date.now() } = {}) {
  const entries = [];
  for (const name of fs.readdirSync(root)) {
    const e = inspect(root, name);
    if (e) entries.push({ ...e, ...decide(e, { now, maxAgeMs, foreignAgeMs }) });
  }
  const total = (list) => list.reduce((n, e) => n + (e.bytes ?? 0), 0);
  const before = total(entries);
  let left = before - total(entries.filter((e) => e.remove));
  // Over the cap: the oldest folders whose owner is gone, never a running owner or a keep_until.
  for (const e of entries.filter((x) => x.capCandidate).sort((a, b) => a.createdMs - b.createdMs)) {
    if (left <= capBytes) break;
    e.remove = `over the cap, ${(e.bytes / GIB).toFixed(2)} GiB, oldest first`;
    delete e.keep;
    left -= e.bytes;
  }
  return { root, entries, maxAgeMs, foreignAgeMs, bytesBefore: before, bytesAfter: left, capBytes, overCap: left > capBytes, now };
}

/** Remove what the plan says, checking each folder again right before. Returns the outcome. */
export function apply(p) {
  const out = { removed: [], failed: [], skipped: [] };
  const rootReal = fs.realpathSync(p.root);
  for (const e of p.entries.filter((x) => x.remove)) {
    // Fresh look: the owner may have started a run in it, or the entry may have turned into a link.
    const fresh = inspect(p.root, e.name);
    if (!fresh || fresh.kind !== 'dir') { out.skipped.push({ name: e.name, why: fresh ? fresh.kind : 'gone' }); continue; }
    if (path.dirname(fs.realpathSync(fresh.dir)) !== rootReal) { out.skipped.push({ name: e.name, why: 'resolves outside the root' }); continue; }
    // What still protects it (a running owner, keep_until, a foreign owner) wins over the plan.
    const d = decide(fresh, { now: Date.now(), maxAgeMs: p.maxAgeMs, foreignAgeMs: p.foreignAgeMs });
    const byCap = /^over the cap/.test(e.remove);
    if (!(d.remove || (byCap && d.capCandidate))) { out.skipped.push({ name: e.name, why: d.keep }); continue; }
    try { removeTree(fresh.dir); out.removed.push({ name: e.name, bytes: e.bytes, files: e.files }); } catch (err) { out.failed.push({ name: e.name, error: err.message }); }
  }
  return out;
}

const gib = (b) => `${(b / GIB).toFixed(2)} GiB`;

function parseArgs(argv) {
  const o = { apply: false, json: false, root: scratchRoot(), capGib: DEFAULTS.capGib, maxAgeHours: DEFAULTS.maxAgeHours };
  const num = (flag, v) => { const n = Number(v); if (!Number.isFinite(n) || n < 0) throw new Error(`${flag} needs a number of at least 0`); return n; };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--apply') o.apply = true;
    else if (a === '--dry-run') o.dryRun = true;
    else if (a === '--json') o.json = true;
    else if (a === '--root') o.root = path.resolve(argv[++i] ?? '');
    else if (a === '--cap-gib') o.capGib = num(a, argv[++i]);
    else if (a === '--max-age-hours') o.maxAgeHours = num(a, argv[++i]);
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
  const p = plan(o.root, { capBytes: o.capGib * GIB, maxAgeMs: o.maxAgeHours * HOUR });
  const done = o.apply ? apply(p) : null;
  if (o.json) {
    console.log(JSON.stringify({ root: p.root, applied: o.apply, capGib: o.capGib, bytesBefore: p.bytesBefore, bytesAfter: p.bytesAfter, overCap: p.overCap,
      entries: p.entries.map(({ name, kind, bytes, files, remove, keep }) => ({ name, kind, bytes, files, action: remove ? 'remove' : 'keep', why: remove ?? keep })), ...(done && { result: done }) }, null, 2));
  } else {
    console.log(`scratch-sweep ${o.apply ? '--apply' : '--dry-run'}: ${p.root}, ${p.entries.length} entries, ${gib(p.bytesBefore)}, cap ${o.capGib} GiB`);
    for (const e of p.entries) console.log(`  ${e.remove ? (o.apply ? 'remove' : 'would remove') : 'keep'}  ${e.name}  ${e.bytes != null ? gib(e.bytes) : '-'}  ${e.remove ?? e.keep}`);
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
