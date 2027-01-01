// The update transaction's phases for upgrade.mjs (v0.52 E+F contract 4.3 to 4.6): prepare, commit,
// finalize, rollback and recover, on the journal, lock and switch in update-transaction.mjs (F2).
// The from-core (this process) drives every phase (D16). The to-core is only asked to validate
// (its packs.mjs check) and to migrate (its migrate.mjs).
//
// Layouts. In the versions layout prepare installs each moving release in its own folder while
// everything runs, and the switch moves links. In a single checkout (D24) nothing can be installed
// before the switch: prepare only records, commit fast-forwards and installs, and a rollback resets
// each checkout to its *from* revision and installs again.

import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { execFileSync, spawnSync } from '../../../packages/core-lib/src/child-process.mjs';
import { readLock } from '../../../packages/core-lib/src/locks.mjs';
import { advance, begin, ensureSelection, loadSelection, lockHolderGone, pendingNotice, pendingTransaction, recover, recoverCommand, rollback, txnRoot, updateLockFile } from './update-transaction.mjs';
import { activeIds, checkPacks } from './pack-check.mjs';
import { revertMigrationRun } from './migrations.mjs';
import { readRun } from './migration-runs.mjs';
import { configFileOf, stateDirOf } from './legacy-names.mjs';
import { artifactOf, folderKind, folderRevision, linkTarget, readState, samePath, takeInstallLock, versionDirName } from './versions.mjs';
import { inspectDashboardOwner, startedAtMs } from './dashboard-ownership.mjs';

const coded = (code, message) => Object.assign(new Error(message), { code });
const git = (dir, ...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const PREPARED = 'prepared.json';

// ------------------------------------------------------------------ selections

/**
 * The *from* repos: the core and each pack repo of the plan ({ name, dir, current }). In the versions
 * layout only the repos registered in state.json (a moving one must be: plan check 2), each at the
 * folder its link points to. In a single checkout each repo is its own folder, with no link.
 * `packIds` maps a pack repo's dir to its pack id.
 */
export function fromRepos({ core, packs, root = null, state = null, packIds = new Map() }) {
  const out = [];
  for (const [role, r] of [['core', core], ...packs.map((p) => ['pack', p])]) {
    const reg = root ? state?.repos?.[r.name] : null;
    if (root && !reg) continue;
    const dir = root ? path.join(root, versionDirName(r.name, r.current)) : r.dir;
    if (root && !samePath(reg.link, dir)) throw coded('layout-mismatch', `${r.name}: its link ${reg.link} does not point at ${dir}`);
    const artifact = root ? artifactOf(dir) : null;
    out.push({ name: r.name, role, packId: role === 'pack' ? packIds.get(r.dir) ?? null : null, link: root ? reg.link : null, dir, version: r.current, revision: root ? folderRevision(dir) : git(dir, 'rev-parse', 'HEAD'), ...(artifact && { artifact }) });
  }
  return out;
}

/** The *to* repos: each moving repo ({ name, target, revision, prepared }) at its release; an artifact one with its digest. */
export const toRepos = (from, moves) => from.map((r) => {
  const m = moves.find((x) => x.name === r.name && x.target);
  if (!m) return r;
  const { artifact: _was, ...rest } = r;
  const artifact = m.prepared ? artifactOf(m.prepared) : null;
  return { ...rest, version: m.target, revision: m.revision, dir: m.prepared ?? r.dir, ...(artifact && { artifact }) };
});

const coreOf = (repos) => repos.find((r) => r.role === 'core');
const txnOf = (ws, id, root) => ({ id, dir: path.join(txnRoot(ws), id), workspace: path.resolve(ws), root });

/** Run a core's packs.mjs check (read only). Throws `to-core-unsupported` for a core without it. */
function runCheck(coreDir, ws, whatIf = null) {
  const script = path.join(coreDir, 'ops', 'scripts', 'packs.mjs');
  if (!fs.existsSync(script)) throw coded('to-core-unsupported', `core ${coreDir} has no ops/scripts/packs.mjs: it cannot validate a transaction (a core before v0.52)`);
  const r = spawnSync(process.execPath, [script, 'check', '--ws', ws, '--json', ...(whatIf ? ['--what-if', whatIf] : [])], { encoding: 'utf8', windowsHide: true });
  try { return JSON.parse(r.stdout); } catch { throw coded('check-failed', `packs.mjs check in ${coreDir} failed (exit ${r.status}): ${(r.stderr || r.stdout).trim().split('\n').filter((l) => !/^\[dodd\] (?:not )?handed to /.test(l)).slice(-2).join(' ')}`); }
}

/**
 * The candidate lock (4.3 prepare, 1.3): the pins of the current lock, each moved to what is planned. The
 * planned folders are read through the gate and checked as releases (lib/pack-provenance.mjs, the full 1.3
 * check on the folder that will run), then planLock decides each pinned entry. A pack without a pin stays
 * without one: adding pins is the owner's explicit `dodd packs lock` (D5), or `add` (the ids `dodd packs
 * install` was told to install). A blocker on a pinned or added pack (a
 * release that does not verify, a moved tag, an identity problem) refuses before anything stops.
 * `stopped` (the updater only) are the packs the owner lets stop: one outside the new core's range keeps its pin.
 * `planned` is for the preflight, which reads planned copies of the releases (gatherPacks' `planned`).
 */
export async function candidateLock({ ws, toCore, moduleRoots, add = [], stopped = null, planned }) {
  const { gatherPacks } = await import('../packs.mjs');
  const { planLock } = await import('./pack-lock-plan.mjs');
  const { stringifyPacksLock } = await import('../../../packages/core-lib/src/pack-host.mjs');
  const g = gatherPacks({ workspaceRoot: ws, coreRoot: toCore.dir, coreVersion: toCore.version, moduleRoots, planned });
  if (!g.lock.parsed?.ok) throw coded('lock-invalid', `dodd.packs.lock.json is invalid: ${(g.lock.parsed?.errors ?? []).slice(0, 2).map((e) => e.message).join('; ')}`);
  const current = { ...g.lock.parsed.lock, text: g.lock.text };
  const plan = planLock({ current, packs: g.packs, allowStopped: stopped ?? [] });
  const blocked = plan.blockers.filter((b) => b.id === null || current.packs.has(b.id) || add.includes(b.id));
  // Only the updater has the option, so only its refusal names it.
  const hint = (b) => (stopped && b.code === 'core-out-of-range' ? ` (--allow-stopped ${b.id} keeps it installed and held)` : '');
  if (blocked.length) throw coded('lock-blocked', `the pack lock cannot follow the planned releases: ${blocked.map((b) => `${b.id ?? 'lock'}: ${b.code}: ${b.message}${hint(b)}`).join('; ')}`);
  const next = new Map([...current.packs].map(([id, pin]) => [id, plan.lock.packs.get(id) ?? pin]));
  for (const id of add) if (plan.lock.packs.has(id)) next.set(id, plan.lock.packs.get(id));
  return Buffer.from(stringifyPacksLock({ schema: plan.lock.schema, packs: next }));
}

/** Pack ids the plan calls active but the check holds, and a launch strategy that does not resolve. */
function unmet(expected, result) {
  const active = new Set(activeIds(result));
  const held = expected.filter((id) => !active.has(id)).map((id) => {
    const p = result.packs.find((x) => x.id === id);
    return `${id}${p ? ` (${p.state}: ${p.reasons.join(', ') || 'held'})` : ' (missing)'}`;
  });
  return [...held.map((h) => `pack ${h} is not active`), ...(result.launch.ok ? [] : [`the launch strategy does not resolve: ${result.launch.reason}`])];
}

// ------------------------------------------------------------------ phases

/**
 * Prepare (4.3): begin the transaction, install each moving release in its own folder (`install(m)`
 * returns it; versions layout only), smoke-test the to-core (`smoke(dir)`), check the ranges again
 * (`recheck()`), then let the to-core's gate judge the candidate: every pack active now, apart from
 * the ones the owner let stop, must be active on the planned folders and the candidate lock, and the
 * launch strategy must resolve. Journal `prepared`; any failure leaves it `abandoned`, with nothing
 * that runs touched. Returns the txn.
 */
export async function prepare({ ws, root, planId, from, moves, consents, ownerPid, lockBytes, yaml, install, smoke, recheck, log = () => {} }) {
  const b = begin({ workspace: ws, root, kind: 'update', planId, from: { repos: from }, consents, ownerPid });
  if (!b.ok) throw coded(b.code, b.message);
  const { txn } = b;
  try {
    for (const m of moves) if (root && m.target) m.prepared = await install(m);
    const to = toRepos(from, moves);
    const toCore = coreOf(to);
    const coreMoves = toCore && toCore.revision !== coreOf(from)?.revision;
    if (root && coreMoves) smoke(toCore.dir);
    await recheck();
    const expected = activeIds(await checkPacks({ ws })).filter((id) => !(consents.stopped ?? []).includes(id));
    // A single checkout has no planned folder to run: the to-core's gate runs after the switch (V2), and
    // the plan refuses a pinned pack that would move there (lock-needs-layout).
    let toLock = lockBytes ?? null;
    if (root) {
      const cfg = (() => { try { return yaml.parse(fs.readFileSync(configFileOf(ws), 'utf8')) ?? {}; } catch { return {}; } })();
      const roots = {};
      const planned = [];
      for (const r of (cfg.moduleRoots ?? []).filter((x) => typeof x === 'string')) {
        const resolved = path.resolve(ws, r);
        let at = resolved;
        for (const m of moves.filter((x) => x.prepared && x.install?.link)) {
          const rel = path.relative(m.install.link, resolved);
          if (rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))) at = roots[r] = path.join(m.prepared, rel);
        }
        planned.push(at);
      }
      if (lockBytes) toLock = await candidateLock({ ws, toCore, moduleRoots: [path.join(toCore.dir, 'modules'), ...planned], stopped: consents.stopped ?? [] });
      const candidate = path.join(txn.dir, 'candidate.lock.json');
      if (toLock) fs.writeFileSync(candidate, toLock);
      const whatIf = path.join(txn.dir, 'what-if.json');
      fs.writeFileSync(whatIf, JSON.stringify({ coreVersion: toCore.version, lockFile: toLock ? candidate : null, roots }, null, 2));
      const problems = unmet(expected, runCheck(toCore.dir, ws, whatIf));
      if (problems.length) throw coded('candidate-held', `the to-core's gate does not accept the planned selection: ${problems.join('; ')}`);
      log(`candidate checked by core ${toCore.version}: ${expected.length} pack(s) stay active`);
    }
    fs.writeFileSync(path.join(txn.dir, PREPARED), JSON.stringify({ expected }, null, 2));
    advance(txn, 'prepared', { to: { repos: to }, toLock });
    return txn;
  } catch (e) {
    try { advance(txn, 'abandoned', { result: { code: e.code ?? 'prepare-failed', message: e.message } }); } catch { /* the journal says why it cannot move */ }
    throw e;
  }
}

/** Whether something listens on 127.0.0.1:<port>. */
export function listening(port) {
  return new Promise((resolve) => {
    const s = net.connect(port, '127.0.0.1');
    s.once('connect', () => { s.destroy(); resolve(true); });
    s.once('error', () => resolve(false));
  });
}

/** The release folders the committed selection and the one before it name (4.6: GC keeps them). */
export function selectionDirs(ws) {
  const out = [];
  for (const name of ['current', 'previous']) {
    let sel = null;
    try { sel = JSON.parse(fs.readFileSync(path.join(ws, '.dodd', 'updates', 'selections', `${name}.json`), 'utf8')); } catch { continue; }
    for (const r of sel?.repos ?? []) if (r.link && typeof r.dir === 'string') out.push({ dir: r.dir, why: `named by the ${name} committed selection` });
  }
  return out;
}

/** state.json's repos after the switch: each moving repo's kind, current, previous and history. */
export function stateAfter(root, from, to, extra = {}) {
  const repos = structuredClone(readState(root)?.repos ?? {});
  for (const t of to) {
    const f = from.find((x) => x.name === t.name);
    const r = repos[t.name];
    if (!r || f.version === t.version) continue;
    r.history = [...(r.history || []), { at: new Date().toISOString(), from: f.version, to: t.version, ...extra }];
    r.previous = f.version;
    r.current = t.version;
    // A repo can change kind at an update (git -> artifact); the folder it leaves stays as previous,
    // and so does its store, so a rollback to it is an ordinary switch back.
    const kind = folderKind(t.dir);
    if (kind) r.kind = kind;
  }
  return repos;
}

/**
 * In the versions layout the switch holds versions/.install.lock, the lock the bootstrap CLI's `dodd setup`
 * holds for its whole run (lib/versions.mjs takeInstallLock): the two never move links or state.json at the
 * same time. Returns its release (a no-op in a single checkout); throws `busy` while another process holds it.
 */
const switchLock = (txn) => (txn.root ? takeInstallLock(txn.root) : () => {});

/**
 * Whether the links and state.json are still the *from* selection: a `dodd setup` (or a hand edit) between
 * prepare and commit moved them. Returns the differences, as lines.
 */
function fromMoved(txn, from) {
  if (!txn.root) return [];
  const repos = readState(txn.root)?.repos ?? {};
  return from.filter((r) => r.link).flatMap((r) => [
    ...(samePath(linkTarget(r.link) ?? '', r.dir) ? [] : [`${r.link} no longer points at ${r.dir}`]),
    ...(repos[r.name]?.current === r.version ? [] : [`state.json names ${r.name} ${repos[r.name]?.current ?? '(none)'}, not ${r.version}`]),
  ]);
}

/**
 * Commit (4.4, 4.5), with the dashboard stopped: `switching`, the switch (lock, pack links, core
 * link, state.json; in a single checkout `switchSingle(journal)` fast-forwards and installs),
 * `switched`; the to-core's migrations (`migrate(toCore, journal)` returns { ok, run, error }; V3),
 * `migrated`; the to-core's gate on the real lock and module roots (V2), `verified`. Any failure
 * (V1, V2, V3) rolls back and is rethrown with `rolledBack` set to the rollback's journal.
 * All of it holds versions/.install.lock (switchLock). When another installer holds it, or moved the
 * links since prepare, nothing is switched: the transaction is abandoned (`busy`, `selection-moved`).
 */
export async function commit(txn, { migrate, switchSingle, restoreSingle, fault = () => {}, log = () => {} }) {
  let release;
  try {
    release = switchLock(txn);
    const moved = fromMoved(txn, loadSelection(txn, 'from').repos);
    if (moved.length) throw coded('selection-moved', `the versions folder changed since this update was prepared (another installer, such as dodd setup, ran): ${moved.join('; ')}`);
  } catch (e) {
    release?.();
    e.rolledBack = advance(txn, 'abandoned', { result: { code: e.code ?? 'commit-refused', message: e.message } });
    throw e;
  }
  try {
    return await switchAndVerify(txn, { migrate, switchSingle, restoreSingle, fault, log });
  } finally {
    release();
  }
}

async function switchAndVerify(txn, { migrate, switchSingle, restoreSingle, fault, log }) {
  let j = advance(txn, 'switching');
  try {
    const to = loadSelection(txn, 'to');
    if (txn.root) to.state = stateAfter(txn.root, j.from.repos, j.to.repos);
    ensureSelection(to, { workspace: txn.workspace, root: txn.root, order: 'switch', fault });
    if (!txn.root) switchSingle(j);
    advance(txn, 'switched');
    const toCore = coreOf(j.to.repos).dir;
    const mig = await migrate(toCore, j);
    // A failed run was already reverted by migrate.mjs; the rollback reverts it again, which changes nothing.
    j = advance(txn, 'switched', { migrationRun: mig.run ?? null });
    if (!mig.ok) throw coded('migrations-failed', mig.error);
    advance(txn, 'migrated');
    const { expected } = JSON.parse(fs.readFileSync(path.join(txn.dir, PREPARED), 'utf8'));
    const problems = unmet(expected, runCheck(toCore, txn.workspace));
    if (problems.length) throw coded('verify-failed', `after the switch, core ${coreOf(j.to.repos).version}'s gate: ${problems.join('; ')}`);
    log(`verified: ${expected.length} pack(s) active on core ${coreOf(j.to.repos).version}`);
    return advance(txn, 'verified');
  } catch (e) {
    try { e.rolledBack = rollbackTxn(txn, { restoreSingle, fault }); } catch (r) { e.rollbackError = r; }
    throw e;
  }
}

/** Finalize (4.3): `committed` (saves the selections and releases the update lock), then `gc()`. */
export function finalize(txn, { gc = () => {} } = {}) {
  const j = advance(txn, 'committed', { result: { code: 'committed' } });
  gc();
  return j;
}

/**
 * Revert the transaction's migration run (5.4). A file changed since the run is left alone; the
 * message names the copy of it from before the update and the two ways out.
 */
const revertMigrations = (ws) => (run) => {
  const r = revertMigrationRun(ws, run);
  if (r.state === 'reverted') return { ok: true, conflicts: [], message: null };
  let images = new Map();
  try {
    const { dir, record } = readRun(stateDirOf(ws), run);
    images = new Map(record.entries.filter((e) => e.before?.file).map((e) => [e.path, path.join(dir, e.before.file)]));
  } catch { /* the run folder is gone: name the files only */ }
  const files = r.conflicts.map((c) => `${c}${images.has(c) ? ` (its version from before the update: ${images.get(c)})` : ''}`);
  return { ok: false, conflicts: r.conflicts, message: `changed since the migration ran, so left alone: ${files.join('; ')}. Restore either version of each (the one from before the update, or the migrated one you have now), then run ${recoverCommand(ws)}; or keep them as they are: ${recoverCommand(ws)} --keep-changes` };
};
const runFinder = (ws) => (j) => runOfTxn(ws, j.id);

/**
 * An install move (kind `install`, contract 3.2) back out: the new link removed and the folder it replaced
 * renamed back from versions/<repo>@<version>-legacy. Idempotent; nothing for a journal without such a repo.
 */
export function restoreMoved(j) {
  for (const f of j.from.repos.filter((r) => !r.link)) {
    const t = j.to?.repos.find((r) => r.name === f.name);
    if (!t?.link || !j.root) continue;
    try { if (fs.lstatSync(t.link).isSymbolicLink()) (process.platform === 'win32' ? fs.rmdirSync : fs.unlinkSync)(t.link); } catch { /* no link */ }
    const legacy = path.join(j.root, `${f.name}@${f.version}-legacy`);
    if (!fs.existsSync(f.dir) && fs.existsSync(legacy)) fs.renameSync(legacy, f.dir);
  }
}

/**
 * Rollback (4.5) to the *from* selection, run by this (from-)core. One that switched nothing yet is abandoned.
 * The switch back holds versions/.install.lock (re-entrant: a failed commit already holds it).
 */
export function rollbackTxn(txn, { restoreSingle = () => {}, fault } = {}) {
  if (['preparing', 'prepared'].includes(pendingTransaction(txn.workspace)?.state)) return advance(txn, 'abandoned', { result: { code: 'abandoned' } });
  const release = switchLock(txn);
  try {
    return rollback(txn, { fault, findRun: runFinder(txn.workspace), revertMigrations: revertMigrations(txn.workspace), restore: (j) => { if (!txn.root) restoreSingle(j); restoreMoved(j); } });
  } finally {
    release();
  }
}

/**
 * Whether this workspace's dashboard runs from the *to* selection: the launcher's ownership record
 * proves a live dashboard, started after the journal reached `verified` (the core link pointed at
 * the to-core from then on).
 */
export function dashboardOnTo(ws, port) {
  return (j) => {
    try {
      const proof = inspectDashboardOwner(ws, port);
      const root = proof?.targets.find((p) => p.pid === proof.root);
      // macOS gives the start in whole seconds. The old dashboard was stopped long before `verified`.
      return !!root && startedAtMs(root) + 1000 > Date.parse(j.updatedAt);
    } catch { return false; }
  };
}

/**
 * Recovery (4.6). In the versions layout it holds versions/.install.lock while it rolls back or commits:
 * while another installer holds it, recovery refuses (`busy`) and changes nothing.
 */
export function recoverWs(ws, { port, restoreSingle = () => {}, ownerPid, fault, keepChanges = false } = {}) {
  const pending = pendingTransaction(ws);
  const root = pending?.root ?? null;
  // Its updater still runs it: refused before the install lock is taken, so a recovery attempt never makes
  // that updater's commit find the lock held and abandon. (recover() checks this again, with the birth.)
  if (pending?.pid && pending.state !== 'invalid' && pending.pid !== (ownerPid ?? process.pid) && !lockHolderGone({ pid: pending.pid, birth: pending.birth ?? null })) {
    return { ok: false, code: 'txn-live', message: `transaction ${pending.id} is still being run (pid ${pending.pid})` };
  }
  if (pending?.state === 'invalid') return { ok: false, code: pending.code, message: pendingNotice(pending, ws) };
  let release;
  try { release = root ? takeInstallLock(root) : () => {}; } catch (e) { return { ok: false, code: e.code, message: e.message }; }
  try {
    return recover({ workspace: ws, ownerPid, fault, keepChanges, findRun: runFinder(ws), revertMigrations: revertMigrations(ws), restore: (j) => { if (j.layout === 'single') restoreSingle(j); restoreMoved(j); }, observedRunning: dashboardOnTo(ws, port) });
  } finally {
    release();
  }
}

/**
 * A phase command's transaction: the workspace's unfinished journal must be `id`, and the update
 * lock must name it (4.6). Returns { txn, journal }.
 */
export function phaseTxn(ws, id) {
  const pending = pendingTransaction(ws);
  if (!pending || pending.id !== id) throw coded('txn-unknown', `transaction ${id} is not the unfinished transaction of this workspace${pending ? ` (${pending.id} is ${pending.state})` : ''}`);
  if (pending.state === 'invalid') throw coded(pending.code, pending.message);
  if (readLock(updateLockFile({ workspace: ws, root: pending.root }))?.journal !== id) throw coded('txn-lock', `the update lock does not name transaction ${id}: run ${recoverCommand(ws)}`);
  return { txn: txnOf(ws, id, pending.root), journal: pending };
}

/** The migration run that transaction `id` made, or null. */
export function runOfTxn(ws, id) {
  const dir = path.join(stateDirOf(ws), 'migrations', 'runs');
  for (const run of fs.existsSync(dir) ? fs.readdirSync(dir).sort().reverse() : []) {
    try { if (JSON.parse(fs.readFileSync(path.join(dir, run, 'run.json'), 'utf8')).txn === id) return run; } catch { /* not a run */ }
  }
  return null;
}
