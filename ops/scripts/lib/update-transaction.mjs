// The update transaction (the v0.52 E+F contract, 4.3 to 4.6 and 4.10): the journal, the
// update lock, ensureSelection and recovery. upgrade.mjs drives it (F3, F4).
//
// A selection is what runs together: the bytes of dodd.packs.lock.json (or none), each repo's
// link and the version folder it points at, and the `repos` part of versions/state.json.
// ensureSelection makes the disk equal one. Every step is "make X equal its target", so a
// crash at any point is repaired by running it again. Recovery never runs a forward step
// (D15): it abandons a transaction that switched nothing, rolls back one that did, and
// commits only one whose every step finished and whose dashboard is observed running on the
// *to* selection. The from-core drives all of it (D16).

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { takeLock, releaseLock, readLock } from '../../../packages/core-lib/src/locks.mjs';
import { readState, writeState, samePath } from './versions.mjs';
import { processSnapshot } from './dashboard-ownership.mjs';
import { writeReceiptAtomic as writeAtomic } from './update-receipts.mjs';

export const TXN_SCHEMA = 'dodd.update-txn/1';
export const SELECTION_SCHEMA = 'dodd.selection/1';
export const LOCK_FILE_NAME = 'dodd.packs.lock.json';
const BACK = 'rolling-back';
const NEXT = {
  preparing: ['prepared', 'abandoned'], prepared: ['switching', 'abandoned'],
  switching: ['switched', BACK], switched: ['migrated', BACK], migrated: ['verified', BACK], verified: ['committed', BACK],
  [BACK]: ['rolled-back', 'rollback-incomplete'], 'rollback-incomplete': [BACK],
  committed: [], 'rolled-back': [], abandoned: [],
};
export const TXN_STATES = Object.freeze(Object.keys(NEXT));
/** A journal in any other state blocks a new transaction until recovery finishes it. */
export const FINISHED = Object.freeze(['committed', 'rolled-back', 'abandoned']);

const win = process.platform === 'win32';
const updatesDir = (ws) => path.join(ws, '.dodd', 'updates');
export const txnRoot = (ws) => path.join(updatesDir(ws), 'txn');
/** `<versions root>/update.lock` in the versions layout, `<workspace>/.dodd/updates/update.lock` otherwise. */
export const updateLockFile = ({ workspace, root = null }) => (root ? path.join(root, 'update.lock') : path.join(updatesDir(path.resolve(workspace)), 'update.lock'));
const journalFile = (dir) => path.join(dir, 'journal.json');
const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');
const lockInfo = (bytes) => (bytes ? { present: true, sha256: sha256(bytes) } : { present: false, sha256: null });
const coded = (code, message) => Object.assign(new Error(message), { code });
const refuse = (code, message, extra = {}) => ({ ok: false, code, message, ...extra });
const txnOf = (workspace, root, id) => ({ id, dir: path.join(txnRoot(workspace), id), workspace, root });
function readBytes(file) {
  try { return fs.readFileSync(file); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
}
/** Bytes or nothing: an atomic, flushed write, or a removal. */
const putBytes = (file, bytes) => (bytes ? writeAtomic(file, bytes) : fs.rmSync(file, { force: true }));

// ------------------------------------------------------------------ the update lock

const validPid = (pid) => Number.isInteger(pid) && pid > 1 && pid <= 0x7fffffff;
function definitelyGone(pid) {
  try { process.kill(pid, 0); return false; } catch (e) { return e.code === 'ESRCH'; }
}

/**
 * True only when the lock's holder is proven gone: its pid is free, or it belongs to a process
 * born at another time (a reused pid). A live pid whose identity cannot be read keeps the lock:
 * missing OS metadata is not evidence that the holder went away.
 *
 * A pid can answer although the listing doesn't know it, or has no birth for it: the system gave the
 * number to a new process since the listing. So one fresh listing is asked for: `snapshot({ fresh: true })`,
 * where a caller that keeps its listing must take a new one.
 */
export function lockHolderGone(holder, { snapshot = processSnapshot } = {}) {
  if (!validPid(holder?.pid)) return true;
  const reused = (row) => typeof holder.birth === 'string' && typeof row?.birth === 'string' && row.birth !== holder.birth;
  let row;
  try { row = snapshot().get(holder.pid); } catch { return definitelyGone(holder.pid); }
  if (reused(row)) return true;
  // The process can exit after enumeration, including when recovery reuses
  // the lock's snapshot. Check the PID before treating that snapshot as live.
  if (definitelyGone(holder.pid)) return true;
  if (typeof holder.birth !== 'string' || typeof row?.birth === 'string') return false;
  try { row = snapshot({ fresh: true }).get(holder.pid); } catch { return definitelyGone(holder.pid); }
  return reused(row) || definitelyGone(holder.pid);
}

/**
 * Take the update lock for `txnId`, held by `ownerPid` (update.mjs passes its own pid; a bare run
 * holds it itself). Returns takeLock's result plus `birth`, the owner's OS start time (or null).
 */
function acquire({ workspace, root, ownerPid = process.pid, snapshot = processSnapshot }, txnId) {
  let rows;
  const snap = ({ fresh = false } = {}) => (rows = (!fresh && rows) || snapshot());
  let birth = null;
  try { birth = snap().get(ownerPid)?.birth ?? null; } catch { /* then stale only once the pid is free */ }
  const record = { pid: ownerPid, birth, startedAt: new Date().toISOString(), workspace: workspace ? path.resolve(workspace) : null, journal: txnId };
  const taken = takeLock(updateLockFile({ workspace, root }), record, { isStale: (h) => lockHolderGone(h, { snapshot: snap }) });
  // Re-entrant for the same driver: update.mjs holds the lock for its transaction and runs
  // upgrade.mjs --recover --owner-pid <its pid> for that same journal. Same pid, same birth, same journal.
  const h = taken.holder;
  if (!taken.ok && h && h.pid === ownerPid && typeof birth === 'string' && h.birth === birth && h.journal === txnId) {
    return { ok: true, reentrant: true, holder: h, birth, snap, release: () => {} };
  }
  return { ...taken, birth, snap, release: () => releaseIfHeld({ workspace, root }, txnId, ownerPid) };
}
function releaseIfHeld(txn, id, pid) {
  const file = updateLockFile(txn);
  const h = readLock(file);
  if (h?.journal === id && (pid === undefined || h.pid === pid)) releaseLock(file);
}

// ------------------------------------------------------------------ the journal

const isRepo = (r) => r && typeof r.name === 'string' && ['core', 'pack'].includes(r.role) && (r.link === null || typeof r.link === 'string')
  && typeof r.dir === 'string' && /^\d+\.\d+\.\d+$/.test(r.version ?? '');
const isSide = (s) => s && typeof s.lock?.present === 'boolean' && Array.isArray(s.repos) && s.repos.every(isRepo);
/** Why a journal cannot be acted on (`journal-schema`), or null. */
function journalProblem(j) {
  if (j?.schema !== TXN_SCHEMA) return `schema ${JSON.stringify(j?.schema)} is not ${TXN_SCHEMA}`;
  if (typeof j.id !== 'string' || !TXN_STATES.includes(j.state) || !isSide(j.from) || (j.to !== null && !isSide(j.to)) || !Number.isInteger(j.pid) || (j.root !== null && typeof j.root !== 'string')) return 'its fields are not a transaction journal';
  return null;
}
function readJournal(dir) {
  const j = JSON.parse(retrying(() => fs.readFileSync(journalFile(dir), 'utf8')));
  const problem = journalProblem(j);
  if (problem) throw coded('journal-schema', `the journal in ${dir}: ${problem}`);
  return j;
}

/**
 * The oldest unfinished journal of this workspace, or null. One that cannot be read or acted on
 * is pending too, as { id, state: 'invalid', code, message }: it blocks a new transaction.
 */
export function pendingTransaction(workspace) {
  const root = txnRoot(path.resolve(workspace));
  for (const id of fs.existsSync(root) ? fs.readdirSync(root).sort() : []) {
    if (!fs.existsSync(journalFile(path.join(root, id)))) continue;
    let j;
    // `refused`: the disk or another program keeps the file from being read. It may be whole.
    try { j = readJournal(path.join(root, id)); } catch (e) { return { id, state: 'invalid', code: e.code === 'journal-schema' ? e.code : 'journal-unreadable', refused: /^E[A-Z0-9]+$/.test(String(e.code)), message: e.message }; }
    if (!FINISHED.includes(j.state)) return j;
  }
  return null;
}

/**
 * The versions root's pending marker, `<root>/update.pending` ({ workspace, journal }): a
 * transaction of one workspace blocks every workspace on the same root until its journal is
 * finished, even after the update lock was released (`rollback-incomplete`) or went stale. The
 * next begin overwrites it; a marker whose journal is finished or missing blocks nothing.
 */
const markerFile = (root) => path.join(root, 'update.pending');
function rootPending(root) {
  if (!root) return null;
  let m;
  try { m = JSON.parse(fs.readFileSync(markerFile(root), 'utf8')); } catch { return null; }
  if (typeof m?.workspace !== 'string' || typeof m.journal !== 'string') return null;
  const file = journalFile(path.join(txnRoot(m.workspace), m.journal));
  if (!fs.existsSync(file)) return null; // the marker of a begin that never wrote its journal
  try { if (FINISHED.includes(JSON.parse(fs.readFileSync(file, 'utf8')).state)) return null; } catch { /* unreadable: still pending */ }
  return m;
}

function updateBlocker(root, workspace) {
  const pending = workspace && pendingTransaction(workspace);
  if (pending) return refuse('txn-pending', pendingNotice(pending, workspace), { pending: pending.id });
  const other = rootPending(root);
  return other && refuse('txn-pending', `workspace ${other.workspace} has an unfinished transaction ${other.journal} on the same versions. Finish it first: ${recoverCommand(other.workspace)}`, { pending: other.journal, workspace: other.workspace });
}

function admitUpdate({ workspace, root, ownerPid, snapshot }, id) {
  const taken = acquire({ workspace, root, ownerPid, snapshot }, id);
  if (!taken.ok) return refuse('txn-pending', `another update holds the update lock (pid ${taken.holder?.pid ?? 'unknown'})`, { holder: taken.holder });
  const blocked = updateBlocker(root, workspace);
  if (blocked) { taken.release(); return blocked; }
  return taken;
}

/** Exclude updates while rolling back the versions layout before it has saved selections. */
export function lockLegacyRollback({ workspace, root }) {
  return updateBlocker(root, workspace) ?? admitUpdate({ workspace, root }, 'legacy-rollback');
}

/**
 * 4.8.1-3 in the versions layout: each repo's folder is <root>/<name>@<version>, a real folder
 * inside the root, and its link sits at <org>/packages/<name> (a pack) or <org>/<name> (the core).
 */
function checkLayout(repos, root, allowMissing = []) {
  if (!root) return;
  const org = path.dirname(root);
  for (const r of repos.filter((x) => x.link)) {
    const dir = path.join(root, `${r.name}@${r.version}`);
    const link = r.role === 'core' ? path.join(org, r.name) : path.join(org, 'packages', r.name);
    const real = (() => {
      try { const s = fs.lstatSync(r.dir); return s.isDirectory() && !s.isSymbolicLink(); }
      catch (error) { return error.code === 'ENOENT' && allowMissing.includes(r.dir); }
    })();
    const same = (p, q) => (win ? path.resolve(p).toLowerCase() === q.toLowerCase() : path.resolve(p) === q);
    if (!same(r.dir, dir) || !same(r.link, link) || !real) {
      throw coded('layout-mismatch', `${r.name}: its folder must be ${dir} (a real folder) and its link ${link}`);
    }
  }
}

/** The command that finishes an interrupted update of this workspace, from any folder and without `dodd` on the PATH. */
export const recoverCommand = (ws) => `node "${path.join(import.meta.dirname, '..', 'upgrade.mjs')}" --recover --ws "${ws}" --yes`;

/** Whether another live process runs this unfinished transaction. */
export const stillRun = (pending) => !!pending.pid && pending.state !== 'invalid' && pending.pid !== process.pid && !lockHolderGone({ pid: pending.pid, birth: pending.birth ?? null });

/** What to say about an unfinished transaction: one that a live process still runs is waited for, never recovered. */
export function pendingNotice(pending, ws) {
  if (pending.state === 'invalid' && pending.refused) return `the record of an earlier update can't be opened now (${pending.message}): another program may hold it, or you may not have the right to read it. Close that program, then try again. Leave the folder where it is: it holds the way back`;
  if (pending.state === 'invalid') return `the record of an earlier update can't be read (${pending.message}): ${unreadableJournal(ws, pending.id)}`;
  if (stillRun(pending)) return `another update or rollback runs now (process ${pending.pid}, transaction ${pending.id}, ${pending.state}): wait until it has ended`;
  return `an earlier update did not finish (transaction ${pending.id} is ${pending.state}). Finish it first: ${recoverCommand(ws)}`;
}
const unreadableJournal = (ws, id) => `check with dodd doctor that the core is whole, move the folder ${path.join(txnRoot(path.resolve(ws)), id)} to another place, then try again`;

/** recover.cmd and recover.sh call the from-core by its real path: on Windows a crash can leave no core link. */
function writeRecoverScripts(dir, ws, repos) {
  const core = repos.find((r) => r.role === 'core');
  if (!core?.dir) return;
  const script = path.join(core.dir, 'ops', 'scripts', 'upgrade.mjs');
  const sq = (s) => `'${s.replace(/'/g, "'\\''")}'`;
  const pct = (s) => s.replace(/%/g, '%%'); // cmd expands %…% even inside quotes
  fs.writeFileSync(path.join(dir, 'recover.cmd'), `@echo off\r\nnode "${pct(script)}" --recover --ws "${pct(ws)}" %*\r\n`);
  fs.writeFileSync(path.join(dir, 'recover.sh'), `#!/bin/sh\nexec node ${sq(script)} --recover --ws ${sq(ws)} "$@"\n`, { mode: 0o755 });
}

/**
 * Start a transaction: take the update lock, record the *from* selection (`from.repos`, and
 * copies of the lock bytes and state.json as they are on disk now), journal `preparing`.
 * Refuses with `txn-pending`, changing nothing, while another transaction holds the lock, a
 * journal of this workspace is unfinished, or (versions layout) the root's pending marker names
 * another workspace's unfinished transaction.
 * A repo is { name, role: 'core'|'pack', packId, link, dir, version, revision }.
 */
export function begin({ workspace, root = null, kind = 'update', planId = null, from, consents = {}, ownerPid = process.pid, snapshot, now = new Date() }) {
  const ws = path.resolve(workspace);
  const early = updateBlocker(root, ws);
  if (early) return early;
  checkLayout(from.repos, root);
  const id = `${now.toISOString().replace(/[:.]/g, '-')}-${ownerPid}`;
  const taken = admitUpdate({ workspace: ws, root, ownerPid, snapshot }, id);
  if (!taken.ok) return taken;
  const txn = txnOf(ws, root, id);
  let step = 'marker';
  try {
    if (root) writeAtomic(markerFile(root), { workspace: ws, journal: id });
    step = 'folder';
    fs.mkdirSync(txn.dir, { recursive: true });
    const lockBytes = readBytes(path.join(ws, LOCK_FILE_NAME));
    step = 'from.lock.json';
    putBytes(path.join(txn.dir, 'from.lock.json'), lockBytes);
    step = 'from.state.json';
    putBytes(path.join(txn.dir, 'from.state.json'), root ? readBytes(path.join(root, 'state.json')) : null);
    step = 'recover scripts';
    writeRecoverScripts(txn.dir, ws, from.repos);
    step = 'journal';
    const journal = {
      schema: TXN_SCHEMA, id, kind, state: 'preparing', pid: ownerPid, birth: taken.birth, startedAt: now.toISOString(), updatedAt: now.toISOString(),
      layout: root ? 'versions' : 'single', root: root ? path.resolve(root) : null, planId, from: { lock: lockInfo(lockBytes), repos: from.repos }, to: null,
      consents: { stopped: [], adopted: [], ...consents }, migrationRun: null, result: null,
    };
    writeAtomic(journalFile(txn.dir), journal);
    return { ok: true, txn, journal };
  } catch (error) {
    // A disk that refuses the journal: take back what this call made (the marker, the half-made transaction folder and the
    // update lock), so nothing is left that names a transaction that never started. The caller gets a coded error to report.
    try { if (root && readJsonOrNull(markerFile(root))?.journal === id) fs.rmSync(markerFile(root), { force: true }); } catch { /* best effort */ }
    try { fs.rmSync(txn.dir, { recursive: true, force: true }); } catch { /* best effort */ }
    try { taken.release(); } catch { /* best effort */ }
    // Only a failed disk call is a write failure (its code is an errno name); anything else keeps its own error.
    if (!/^E[A-Z0-9]+$/.test(String(error.code))) throw error;
    throw Object.assign(new Error(`cannot write the update journal (${error.code}, at ${step})`), { code: 'txn-write', step, cause: error });
  }
}
const readJsonOrNull = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };

/**
 * Move the journal to `state` (an atomic, flushed write). `patch` may set `to` with `toLock`
 * (the candidate lock bytes, or null for none), `migrationRun` and `result`. Committing saves
 * the selections; a finished or incomplete journal releases the update lock.
 */
export function advance(txn, state, patch = {}) {
  const j = readJournal(txn.dir);
  if (j.state !== state && !NEXT[j.state]?.includes(state)) throw coded('txn-state', `transaction ${j.id}: ${j.state} -> ${state} is not allowed`);
  if (patch.to) {
    const names = (repos) => repos.map((r) => r.name).sort().join('\n');
    if (names(patch.to.repos) !== names(j.from.repos)) throw coded('selection-mismatch', `transaction ${j.id}: the *to* selection must name the same repos as *from*`);
    checkLayout(patch.to.repos, txn.root);
    putBytes(path.join(txn.dir, 'to.lock.json'), patch.toLock ?? null);
    j.to = { lock: lockInfo(patch.toLock ?? null), repos: patch.to.repos };
  }
  if (state === 'switching' && !j.to) throw coded('txn-state', `transaction ${j.id} has no *to* selection`);
  for (const k of ['migrationRun', 'result']) if (k in patch) j[k] = patch[k];
  Object.assign(j, { state, updatedAt: new Date().toISOString() });
  writeAtomic(journalFile(txn.dir), j);
  if (state === 'committed') saveSelections(txn);
  if (FINISHED.includes(state) || state === 'rollback-incomplete') releaseIfHeld(txn, txn.id);
  return j;
}

/**
 * selections/current.json is the committed journal's *to* selection, previous.json its *from*
 * one, each with its lock bytes beside it. Idempotent: rebuilt from the journal alone, so
 * recover() repeats it when a crash fell between the commit and these files.
 */
export function saveSelections(txn) {
  const j = readJournal(txn.dir);
  if (j.state !== 'committed') throw coded('txn-state', `transaction ${j.id} is ${j.state}, not committed`);
  const dir = path.join(updatesDir(txn.workspace), 'selections');
  for (const [name, side] of [['previous', 'from'], ['current', 'to']]) {
    putBytes(path.join(dir, `${name}.lock.json`), readBytes(path.join(txn.dir, `${side}.lock.json`)));
    writeAtomic(path.join(dir, `${name}.json`), { schema: SELECTION_SCHEMA, txn: j.id, lock: j[side].lock, repos: j[side].repos });
  }
}

/** A side of the journal as a selection for ensureSelection; the *from* side carries its saved state.json repos. */
export function loadSelection(txn, side) {
  const j = readJournal(txn.dir);
  if (!j[side]) throw coded('txn-state', `transaction ${j.id} has no *${side}* selection`);
  const stateBytes = side === 'from' ? readBytes(path.join(txn.dir, 'from.state.json')) : null;
  return { lock: j[side].lock, lockBytes: readBytes(path.join(txn.dir, `${side}.lock.json`)), repos: j[side].repos, state: stateBytes ? JSON.parse(stateBytes).repos ?? null : null };
}

// ------------------------------------------------------------------ the switch

/** Windows refuses an unlink or a junction create for a moment while another process (a scanner) holds the folder. */
function retrying(fn) {
  for (let i = 0; ; i++) {
    try { return fn(); } catch (e) { if (!['EPERM', 'EBUSY'].includes(e.code) || i >= 5) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50 * (i + 1)); }
  }
}

function linkState(link) {
  try { return fs.lstatSync(link).isSymbolicLink() ? 'link' : 'real'; } catch { return 'none'; }
}

/** Point `link` at `target`. Windows: unlink, then create (the gap with no link). Elsewhere: rename a new symlink over it. */
function ensureLink(link, target, gap) {
  const tmp = `${link}.txn-flip`; // POSIX only: a crash before the rename leaves it
  if (!win) fs.rmSync(tmp, { force: true });
  const was = linkState(link);
  if (was === 'link' && samePath(link, target)) return;
  if (!fs.existsSync(target)) throw coded('target-missing', `${target} does not exist`);
  // A fresh org has no packages/ folder until its first pack: make the link's folder (a no-op when it exists).
  fs.mkdirSync(path.dirname(link), { recursive: true });
  if (win) {
    if (was === 'link') retrying(() => fs.unlinkSync(link));
    gap();
    retrying(() => fs.symlinkSync(target, link, 'junction'));
    return;
  }
  fs.symlinkSync(target, tmp, 'dir');
  gap();
  fs.renameSync(tmp, link);
}

/** Check link paths, the versions layout and saved lock bytes. Preparation may allow named folders to be absent. */
export function checkSelection(selection, root, { allowMissing = [] } = {}) {
  for (const r of selection.repos.filter((x) => x.link)) if (linkState(r.link) === 'real') throw coded('link-not-link', `${r.link} is a real folder, not a link: refusing to replace it`);
  checkLayout(selection.repos, root, allowMissing);
  // A saved copy is used only when it is the bytes the journal recorded.
  const { lock, lockBytes } = selection;
  if (lock.present && (!lockBytes || sha256(lockBytes) !== lock.sha256)) throw coded('lock-copy-mismatch', 'the saved lock bytes do not match the journal');
}

/**
 * Make the disk equal `selection` ({ lock: { present, sha256 }, lockBytes, repos, state }).
 * order 'switch': lock, pack links in the given (dependency) order, core link, state.json.
 * order 'rollback': core link, pack links in reverse, lock, state.json.
 * Repos without a link (the single-checkout layout) are the caller's; so is state.json when `state` is null.
 * `fault(point)` is called at `before:<step>`, `after:<step>` and, inside a link move, `gap:<repo>`;
 * the tests throw from it to stop at every point. A link path that is a real folder refuses before any step.
 */
export function ensureSelection(selection, { workspace, root = null, order = 'switch', fault = () => {} } = {}) {
  const ws = path.resolve(workspace);
  const linked = selection.repos.filter((r) => r.link);
  checkSelection(selection, root);
  const lockStep = { name: 'lock', run: () => {
    const { lock, lockBytes } = selection;
    if (lockInfo(readBytes(path.join(ws, LOCK_FILE_NAME))).sha256 !== lock.sha256) putBytes(path.join(ws, LOCK_FILE_NAME), lock.present ? lockBytes : null);
  } };
  const linkStep = (r) => ({ name: `link:${r.name}`, run: () => ensureLink(r.link, r.dir, () => fault(`gap:${r.name}`)) });
  const stateStep = { name: 'state', run: () => {
    const cur = root && selection.state ? readState(root) ?? {} : null;
    if (cur && JSON.stringify(cur.repos ?? null) !== JSON.stringify(selection.state)) writeState(root, { ...cur, repos: selection.state });
  } };
  const packs = linked.filter((r) => r.role !== 'core').map(linkStep);
  const core = linked.filter((r) => r.role === 'core').map(linkStep);
  for (const s of order === 'switch' ? [lockStep, ...packs, ...core, stateStep] : [...core, ...packs.reverse(), lockStep, stateStep]) {
    fault(`before:${s.name}`);
    s.run();
    fault(`after:${s.name}`);
  }
}

/** Whether the lock bytes, every link and state.json's current versions equal `selection`. */
export function selectionOnDisk(selection, { workspace, root = null }) {
  if (lockInfo(readBytes(path.join(path.resolve(workspace), LOCK_FILE_NAME))).sha256 !== selection.lock.sha256) return false;
  const repos = root ? readState(root)?.repos ?? {} : {};
  return selection.repos.every((r) => !r.link || (linkState(r.link) === 'link' && samePath(r.link, r.dir) && (!root || repos[r.name]?.current === r.version)));
}

// ------------------------------------------------------------------ rollback and recovery

const noRevert = (run) => ({ ok: false, conflicts: [], message: `migration run ${run} cannot be reverted: no revert is wired` });

/**
 * Set the *from* selection back (4.5): journal `rolling-back`, revert the migration run, then
 * core link, pack links, lock and state.json. A revert with conflicts still restores the rest
 * and ends `rollback-incomplete`. The caller holds the update lock. `restore(journal)` runs after the
 * links and the lock are back and before the final record: the single-checkout layout resets its
 * checkouts there (D24). It must be idempotent, like every other step. `findRun(journal)` names the
 * transaction's migration run when the journal has none: a crash while the to-core's migrate.mjs ran
 * leaves a run on disk that the journal never recorded.
 */
export function rollback(txn, { fault = () => {}, revertMigrations = noRevert, restore = () => {}, findRun = () => null } = {}) {
  const from = loadSelection(txn, 'from');
  checkSelection(from, txn.root); // refused before anything moves, the journal left as it was
  const j = advance(txn, BACK);
  fault('rollback:migrations');
  let reverted = { ok: true, conflicts: [] };
  // A revert that throws must not stop the rest of the rollback: it counts as incomplete.
  const run = j.migrationRun ?? findRun(j);
  if (run) try { reverted = revertMigrations(run, j); } catch (e) { reverted = { ok: false, conflicts: [], message: e.message }; }
  ensureSelection(from, { workspace: txn.workspace, root: txn.root, order: 'rollback', fault });
  restore(j);
  return reverted.ok
    ? advance(txn, 'rolled-back', { result: { code: 'rolled-back' } })
    : advance(txn, 'rollback-incomplete', { result: { code: 'rollback-incomplete', conflicts: reverted.conflicts, message: reverted.message } });
}

/** Rebuild the selections from the newest committed journal when they are behind it. Returns 'saved', 'current' or 'none'. */
function resaveSelections(ws, root) {
  const dir = txnRoot(ws);
  for (const id of fs.existsSync(dir) ? fs.readdirSync(dir).sort().reverse() : []) {
    let j;
    try { j = readJournal(path.join(dir, id)); } catch { continue; }
    if (j.state !== 'committed') continue;
    let current = null;
    try { current = JSON.parse(fs.readFileSync(path.join(updatesDir(ws), 'selections', 'current.json'), 'utf8')).txn; } catch { /* missing */ }
    if (current === id) return 'current';
    saveSelections(txnOf(ws, root, id));
    return 'saved';
  }
  return 'none';
}

/**
 * Finish an unfinished transaction (4.6). `preparing` or `prepared`: abandoned. `switching` to
 * `verified`, `rolling-back` and `rollback-incomplete`: rolled back. The exception: a `verified`
 * journal whose *to* selection is on disk while `observedRunning(journal)` says this
 * workspace's dashboard runs from the to-core is committed. Refuses with `txn-live` while the
 * transaction's updater (the lock holder, or the journal's own pid and birth) is alive. With
 * nothing pending, it rebuilds the selections when a crash fell between a commit and them.
 * Running it again after any crash converges. `keepChanges` finishes a `rollback-incomplete` journal as
 * `rolled-back` with the files that were left alone recorded: the owner keeps them as they are (the
 * links, the lock and state.json are already the *from* selection).
 */
export function recover({ workspace, root, ownerPid = process.pid, snapshot, fault, revertMigrations, restore, findRun, keepChanges = false, observedRunning = () => false } = {}) {
  const ws = path.resolve(workspace);
  const pending = pendingTransaction(ws);
  if (!pending) return { ok: true, action: 'none', selections: resaveSelections(ws, root ?? null) };
  if (pending.state === 'invalid') return refuse(pending.code, pending.message);
  // The journal names its versions root; recovery with another one would restore the wrong state.json and lock.
  if (root === undefined) root = pending.root;
  else if ((root ? path.resolve(root) : null) !== pending.root && !(root && pending.root && samePath(root, pending.root))) {
    return refuse('root-mismatch', `transaction ${pending.id} belongs to versions root ${pending.root ?? '(none: single checkout)'}, not ${root ?? '(none)'}`);
  }
  if (root) root = pending.root; // the journal's spelling of the same folder: the layout checks compare it
  const taken = acquire({ workspace: ws, root, ownerPid, snapshot }, pending.id);
  if (!taken.ok) return refuse('txn-live', `transaction ${pending.id} is still being run (pid ${taken.holder?.pid ?? 'unknown'})`, { holder: taken.holder });
  // Under the lock, look again: a racing recover may have finished it, or its updater moved it on.
  const again = pendingTransaction(ws);
  if (again?.id !== pending.id || again.state !== pending.state) {
    taken.release();
    return again ? refuse('txn-changed', `transaction ${pending.id} changed while recovery started: run it again`) : { ok: true, action: 'none' };
  }
  // A missing or deleted lock file is no proof: the journal's own updater must be gone too.
  const self = pending.pid === ownerPid && (pending.birth ?? null) === taken.birth;
  if (!self && !lockHolderGone({ pid: pending.pid, birth: pending.birth ?? null }, { snapshot: taken.snap })) {
    taken.release();
    return refuse('txn-live', `transaction ${pending.id} is still being run (pid ${pending.pid})`);
  }
  const txn = txnOf(ws, root, pending.id);
  let journal;
  if (pending.state === 'preparing' || pending.state === 'prepared') journal = advance(txn, 'abandoned', { result: { code: 'abandoned' } });
  else if (pending.state === 'rollback-incomplete' && keepChanges) {
    advance(txn, BACK);
    journal = advance(txn, 'rolled-back', { result: { code: 'rolled-back', keptChanges: pending.result?.conflicts ?? [] } });
  } else if (pending.state === 'verified' && selectionOnDisk(loadSelection(txn, 'to'), { workspace: ws, root }) && observedRunning(pending)) journal = advance(txn, 'committed', { result: { code: 'committed-on-recovery' } });
  else {
    try { journal = rollback(txn, { fault, revertMigrations, restore, findRun }); } catch (e) {
      if (!['lock-copy-mismatch', 'link-not-link', 'layout-mismatch'].includes(e.code)) throw e;
      taken.release();
      return refuse(e.code, `transaction ${pending.id} cannot be rolled back: ${e.message}`);
    }
  }
  return { ok: true, action: journal.state, journal };
}
