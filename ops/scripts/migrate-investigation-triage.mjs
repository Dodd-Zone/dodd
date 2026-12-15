#!/usr/bin/env node
// migrate-investigation-triage.mjs — move investigation triage from the side
// store into the README frontmatter.
//
// The dashboard used to keep investigation triage (status / pinned /
// lastReviewed / linked) in content/vault/investigations/_triage.json. It now
// reads those fields from each README's frontmatter (status, pinned,
// last_reviewed, linked) and falls back to _triage.json only for a README that
// has no `status`. This script empties that fallback:
//
//   - For each slug in _triage.json whose README has no frontmatter `status`,
//     write `status`, plus `pinned` / `last_reviewed` / `linked` when they hold
//     something (a default is left out, which reads back the same).
//   - A README that already has a `status` is never touched: the frontmatter
//     already wins over the side store, so its row is reported and skipped. A
//     skipped row that disagrees, or carries pins/links/review dates the README
//     lacks, is called out, since renaming the store drops it.
//   - When every write succeeded, _triage.json is renamed to
//     _triage.migrated.json (kept, not deleted, so the old rows stay readable).
//
// Only the triage keys are edited in the YAML text; the body and every other
// frontmatter key keep their exact bytes (same approach as the dashboard's
// writeTriage in apps/control-plane/lib/investigations.ts; keep the two in step).
//
// Usage (from the core checkout; DODD_HOME selects the workspace as usual):
//   node ops/scripts/migrate-investigation-triage.mjs            dry run: print what would change
//   node ops/scripts/migrate-investigation-triage.mjs --write    apply it
//   ... --dir <path>   use this investigations folder instead of the workspace's
import fs from 'node:fs';
import path from 'node:path';
import { parseFrontmatter, patchFrontmatter } from '../../packages/core-lib/src/frontmatter.mjs';
import { fileURLToPath } from 'node:url';
import { resolveWorkspace } from './lib/workspace.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
// ---------- args ----------

const args = process.argv.slice(2);
const write = args.includes('--write');
const dirIdx = args.indexOf('--dir');
if (dirIdx !== -1 && !args[dirIdx + 1]) {
  console.error('--dir needs a path');
  process.exit(2);
}
const unknown = args.filter((a, i) => a !== '--write' && a !== '--dir' && (dirIdx === -1 || i !== dirIdx + 1));
if (unknown.length) {
  console.error(`unknown argument(s): ${unknown.join(' ')}`);
  console.error('usage: migrate-investigation-triage.mjs [--write] [--dir <investigations folder>]');
  process.exit(2);
}
const DIR = dirIdx !== -1
  ? path.resolve(args[dirIdx + 1])
  : path.join(resolveWorkspace(REPO_ROOT).contentDir, 'vault', 'investigations');
const STORE = path.join(DIR, '_triage.json');
const MIGRATED = path.join(DIR, '_triage.migrated.json');

// ---------- status words (mirror of MD_STATUS in lib/investigations.ts) ----------

const MD_STATUS = {
  open: 'open', new: 'open', draft: 'open',
  active: 'active', 'in-progress': 'active', 'in progress': 'active', investigating: 'active', wip: 'active',
  resolved: 'resolved', complete: 'resolved', completed: 'resolved', done: 'resolved',
  verified: 'resolved', fixed: 'resolved', closed: 'resolved',
};
const mapStatusWord = (w) => MD_STATUS[w.trim().toLowerCase()] ?? 'open';
const statusWord = (data) => (typeof data.status === 'string' && data.status.trim() ? data.status.trim() : null);
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

const norm = (v) => JSON.stringify(v instanceof Date ? v.toISOString() : v);

// The text edit, checked by parsing it back. Unlike the dashboard this does not
// fall back to a full re-serialise: a migration is run by hand, so a README it
// cannot edit cleanly is reported and left for a person to fix.
function rewrite(raw, updates) {
  const before = parseFrontmatter(raw);
  const out = patchFrontmatter(raw, updates);
  const after = parseFrontmatter(out);
  const ok =
    Object.entries(updates).every(([k, v]) => norm(after.data[k]) === norm(v)) &&
    Object.keys(before.data).every((k) => has(updates, k) || norm(after.data[k]) === norm(before.data[k])) &&
    after.content.replace(/^\r?\n/, '') === before.content.replace(/^\r?\n/, '');
  if (!ok) throw new Error('frontmatter edit did not round-trip cleanly');
  return out;
}

// ---------- run ----------

function fmt(updates) {
  return Object.entries(updates).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join(', ');
}

function main() {
  console.log(`investigations: ${DIR}`);
  console.log(write ? 'mode: WRITE' : 'mode: dry run (pass --write to apply)');
  // A missing folder almost always means DODD_HOME was not set and the code
  // checkout was taken for the workspace; "nothing to do" would read as done.
  if (!fs.existsSync(DIR)) {
    console.error(`no investigations folder at ${DIR}; set DODD_HOME to the workspace or pass --dir`);
    return 1;
  }
  if (!fs.existsSync(STORE)) {
    console.log(fs.existsSync(MIGRATED)
      ? 'nothing to do: _triage.json is gone and _triage.migrated.json exists (already migrated)'
      : 'nothing to do: no _triage.json');
    return 0;
  }
  if (fs.existsSync(MIGRATED)) {
    console.error('refusing: _triage.migrated.json already exists; move it aside before migrating again');
    return 1;
  }
  let store;
  try {
    store = JSON.parse(fs.readFileSync(STORE, 'utf8'));
  } catch (err) {
    console.error(`cannot parse _triage.json: ${err.message}`);
    return 1;
  }
  if (!store || typeof store !== 'object' || Array.isArray(store)) {
    console.error('_triage.json is not an object keyed by slug');
    return 1;
  }

  const counts = { write: 0, skip: 0, missing: 0, failed: 0, warn: 0 };
  for (const [slug, row] of Object.entries(store)) {
    const readme = path.join(DIR, slug, 'README.md');
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(slug) || !fs.existsSync(readme)) {
      console.log(`  missing  ${slug}: no README.md (row dropped with the store)`);
      counts.missing++;
      continue;
    }
    const raw = fs.readFileSync(readme, 'utf8');
    let data;
    try {
      data = parseFrontmatter(raw).data;
    } catch (err) {
      console.log(`  FAILED   ${slug}: cannot read the frontmatter: ${err.message}`);
      counts.failed++;
      continue;
    }
    const word = statusWord(data);
    const rowStatus = MD_STATUS[String(row?.status ?? '')] ?? 'open';

    // The row's non-default extras, keyed by their frontmatter names.
    const extras = {};
    if (row?.pinned === true) extras.pinned = true;
    if (typeof row?.lastReviewed === 'string' && row.lastReviewed) extras.last_reviewed = row.lastReviewed;
    const linked = Array.isArray(row?.linked) ? row.linked.filter((x) => typeof x === 'string' && x.trim()) : [];
    if (linked.length) extras.linked = linked;
    // A README key that is already set wins, so a different value in the row is lost.
    const notes = Object.entries(extras)
      .filter(([k, v]) => has(data, k) && norm(data[k]) !== norm(v))
      .map(([k, v]) => `_triage.json has ${k}: ${JSON.stringify(v)} but the README keeps its own`);

    if (word !== null) {
      const mapped = mapStatusWord(word);
      if (mapped !== rowStatus) notes.unshift(`_triage.json has status "${rowStatus}" but the README keeps "${word}"`);
      for (const [k, v] of Object.entries(extras)) {
        if (!has(data, k)) notes.push(`_triage.json has ${k}: ${JSON.stringify(v)}, which this skip drops`);
      }
      console.log(`  skip     ${slug}: frontmatter already has status "${word}" (-> ${mapped})`);
      for (const n of notes) console.log(`           WARN ${n}; edit the README by hand if the row was right`);
      counts.skip++;
      if (notes.length) counts.warn++;
      continue;
    }

    const updates = { status: rowStatus };
    for (const [k, v] of Object.entries(extras)) if (!has(data, k)) updates[k] = v;

    try {
      const out = rewrite(raw, updates);
      if (write) fs.writeFileSync(readme, out, 'utf8');
      console.log(`  ${write ? 'wrote' : 'write'}    ${slug}: ${fmt(updates)}${raw.startsWith('---') ? '' : ' (new frontmatter block)'}`);
      for (const n of notes) console.log(`           WARN ${n}; edit the README by hand if the row was right`);
      counts.write++;
      if (notes.length) counts.warn++;
    } catch (err) {
      console.log(`  FAILED   ${slug}: ${err.message}`);
      counts.failed++;
    }
  }

  console.log(`\n${counts.write} ${write ? 'written' : 'to write'}, ${counts.skip} skipped (status already in frontmatter), ${counts.missing} without a README, ${counts.failed} failed, ${counts.warn} with warnings`);
  if (counts.failed) {
    console.error('not renaming _triage.json: fix the failed README(s) and run again');
    return 1;
  }
  if (write) {
    fs.renameSync(STORE, MIGRATED);
    console.log('renamed _triage.json -> _triage.migrated.json');
  } else {
    console.log('would rename _triage.json -> _triage.migrated.json');
  }
  return 0;
}

process.exit(main());
