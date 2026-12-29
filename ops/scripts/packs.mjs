#!/usr/bin/env node
// `dodd packs`: the installed packs and the tracked pack lock (contract 1.6).
//
//   node ops/scripts/packs.mjs status [--ws <workspace>] [--core <checkout>] [--json]
//   node ops/scripts/packs.mjs lock --preview [--json] [--adopt <id>@<hash>]... [--remove <id>]...
//   node ops/scripts/packs.mjs lock --write --expected-plan <planId> [--json] [--adopt <id>@<hash>]... [--remove <id>]...
//   node ops/scripts/packs.mjs check [--what-if <file>] [--json]
//   node ops/scripts/packs.mjs add <path> [--yes]                   register a release checkout in the versions layout
//   node ops/scripts/packs.mjs install <id> [--url <clone url>] [--yes]   install a catalog pack's release (lib/pack-install.mjs)
//   node ops/scripts/packs.mjs trust <owner>/<repo> [--url <clone url>] [--write --expected-plan <planId>] [--json]
//   node ops/scripts/packs.mjs untrust <id> [--stop] [--json]
//
// `trust` records that one GitHub repository outside Dodd-Zone may offer releases of one pack
// (lib/pack-trust.mjs): it reads the repository (lib/pack-trust-read.mjs) and shows it with a plan id, and
// `--write` records exactly that plan. `untrust` takes the record away. Neither installs, pins or changes a pack.
//
// `add` and `install` (contract 3.2) show what they would do and change nothing without --yes; they
// refuse while a dashboard of this org listens on --port (default 38472): this workspace's, another
// workspace's beside it (both load <org>/packages), or a listener that does not say which it serves.
// A dashboard of a workspace in another org is left running.
//
// `check` (contract 4.3) is what this core's gate decides, read only (lib/pack-check.mjs): the updater runs
// the to-core's copy with --what-if (the candidate lock and the planned release folders) before anything
// stops, and again without it after the switch.
//
// `status` lists each pack folder the gate sees: its identity, state, pin and release provenance.
// `lock --preview` shows the lock `lock --write` would write (lib/pack-lock-plan.mjs) and its plan id;
// it only reads. `lock --write` writes exactly the previewed plan, and puts the old lock back when a pack
// the plan called active is not active afterwards. The workspace is --ws, else DODD_HOME; the core is --core, else DODD_CORE, else this checkout.
//
// Selftest: node ops/scripts/packs.selftest.mjs

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { gatePacks, identityFiles, installedIdentity } from '../../packages/core-lib/src/pack-gate.mjs';
import { moduleCandidates, moduleRootProblems, moduleRootsOf, readCoreVersion } from '../../packages/core-lib/src/pack-commands.mjs';
import { LOCK_FILE_NAME, TRUSTED_SOURCES, parsePacksLock } from '../../packages/core-lib/src/pack-host.mjs';
import { isMainModule } from '../../packages/core-lib/src/is-main.mjs';
import { defaultExec, verifyRelease } from './lib/pack-provenance.mjs';
import { planLock } from './lib/pack-lock-plan.mjs';
import { stateDirOf } from './lib/legacy-names.mjs';
import { writeReceiptAtomic } from './lib/update-receipts.mjs';
import { lockHolderGone, pendingNotice, pendingTransaction } from './lib/update-transaction.mjs';
import { conflictingDashboardPort, processSnapshot } from './lib/dashboard-ownership.mjs';
import { ELSEWHERE, place } from '../../packages/core-lib/src/lock-owner.mjs';
import { releaseLock, takeLock } from '../../packages/core-lib/src/locks.mjs';
import { checkPacks } from './lib/pack-check.mjs';
import { applyMove, discardPlan, planAdd, planInstall } from './lib/pack-install.mjs';
import { addModuleRoot } from './lib/module-roots.mjs';
import { TRUST_FILE_NAME, brokenTrustText, copyOrigin, dayOf, planTrust, readTrust, reservedPackIds, trustView, writeTrust } from './lib/pack-trust.mjs';
import { clean, readRepository } from './lib/pack-trust-read.mjs';
import { installRelease } from './lib/pnpm.mjs';
import net from 'node:net';
import { parseLaunchPort } from './lib/launch-port.mjs';

const SELF_CORE = fileURLToPath(new URL('../../', import.meta.url));

/** The lock file as { present, text, parsed }; `parsed` is null when absent, `{ ok: false, errors }` when invalid. */
export function readLock(file, { sources = TRUSTED_SOURCES } = {}) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return { present: false, text: null, parsed: null };
    return { present: true, text: null, parsed: { ok: false, errors: [{ path: '$', code: 'unreadable', message: `cannot read the lock (${e.code})` }] } };
  }
  return { present: true, text, parsed: parsePacksLock(text, { sources }) };
}

/**
 * Everything planLock needs about what is installed, read through the real gate:
 * { packs, lock, lockPath, errors, notes }. `packs` has one entry per pack folder (the core excluded) in
 * planLock's shape plus `state` and `fileCount`. `lockFile` replaces the workspace's lock (trusted callers
 * only, as in gatePacks); `moduleRoots` replaces the configured roots; `sources` and `exec` are for tests.
 * `planned(dir)` names a pack folder that is a planned copy of a release, not a checkout (verifyRelease's `planned`).
 */
export function gatherPacks({ workspaceRoot, coreRoot = SELF_CORE, coreVersion = null, lockFile = null, moduleRoots = null, sources = TRUSTED_SOURCES, exec = defaultExec, planned = () => null }) {
  const ws = path.resolve(workspaceRoot);
  const lockPath = lockFile ? path.resolve(ws, lockFile) : path.join(ws, LOCK_FILE_NAME);
  const lock = readLock(lockPath, { sources });
  const roots = moduleRoots ?? moduleRootsOf(ws, coreRoot);
  const modules = moduleCandidates(roots);
  const version = coreVersion ?? readCoreVersion(coreRoot);
  const gate = modules.length
    ? gatePacks({ workspaceRoot: ws, coreRoot, coreVersion: version, lockFile, modules })
    : { decisions: [], folders: [], errors: [], notes: [] };
  const namesOf = new Map();
  gate.decisions.forEach((d, i) => {
    if (!namesOf.has(d.folder)) namesOf.set(d.folder, new Set());
    namesOf.get(d.folder).add(modules[i].name);
  });
  const packs = [];
  for (const f of gate.folders) {
    if (f.kind === 'core') continue;
    const p = {
      id: f.id, kind: f.kind, idSource: f.idSource, dir: f.dir, version: f.version ?? null,
      modules: [...(namesOf.get(f) ?? [])].sort(), held: !!f.held, state: f.state, reasons: f.reasons ?? [],
      identity: null, identityProblem: null, provenance: null, fileCount: null,
    };
    if (f.manifest) {
      const covered = identityFiles(f.dir, f.manifest);
      p.fileCount = covered.files.length;
      p.identityProblem = f.manifest.artifact
        ? { code: 'manifest-artifact', message: 'dodd.pack.yaml has an artifact key, which an installed identity can never match: remove it' }
        : covered.problem;
      if (!covered.problem) p.identity = f.artifact ?? installedIdentity(f.dir, f.manifest) ?? null;
      p.provenance = verifyRelease({ dir: f.dir, id: f.id, version: f.version, sources, exec, planned: planned(f.dir) });
    }
    packs.push(p);
  }
  packs.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : a.dir < b.dir ? -1 : 1));
  return { packs, lock, lockPath, errors: gate.errors, notes: gate.notes ?? [], rootProblems: moduleRoots ? [] : moduleRootProblems(ws) };
}

/** The plan for the current workspace, or { error } when the current lock cannot be read. */
export function previewLock({ adopt = [], remove = [], ...gatherOptions }) {
  const g = gatherPacks(gatherOptions);
  if (g.lock.parsed && !g.lock.parsed.ok) {
    return { error: { code: 'lock-invalid', message: `${LOCK_FILE_NAME} is invalid (${g.lock.parsed.errors.slice(0, 3).map((e) => `${e.path}: ${e.message}`).join('; ')}): fix it, or move it aside and plan a new one` }, gathered: g };
  }
  const current = g.lock.parsed ? { ...g.lock.parsed.lock, text: g.lock.text } : null;
  return { plan: planLock({ current, packs: g.packs, adopt, remove, sources: gatherOptions.sources }), gathered: g };
}

// ------------------------------------------------------------------ write

/** Where the lock bytes from before the last write are kept: { schema, planId, before (exact text, or null when there was no lock) }. */
export const savedLockFile = (ws) => path.join(stateDirOf(ws), 'updates', 'selections', 'packs-write-before.json');

const refuse = (code, message, extra = {}) => ({ ok: false, code, message, ...extra });

/**
 * One writer of the lock or the trust file at a time, from the plan to the check: a second one waits for nothing and
 * is refused. The holder is stale only when its process is proven gone (the update lock's rule).
 */
function underWriteLock(ws, snapshot, work) {
  const lockFile = writeLockFile(ws);
  let birth = null;
  try { birth = snapshot().get(process.pid)?.birth ?? null; } catch { /* stale only once the pid is free */ }
  const taken = takeLock(lockFile, { pid: process.pid, birth, at: place(), startedAt: new Date().toISOString() }, { isStale: (h) => lockHolderGone(h, { snapshot }) });
  if (!taken.ok) return refuse('write-running', `another lock write is running (pid ${taken.holder?.pid ?? 'unknown'}); run the preview again when it has finished. If that process isn't Dodd, and no Dodd runs ${ELSEWHERE}, it is safe to delete ${lockFile}`);
  try {
    return work();
  } finally {
    releaseLock(lockFile);
  }
}

/** The gate's state for each contract pack id, with the first reason: what the workspace runs right now. */
function gateStates({ workspaceRoot, coreRoot, coreVersion = null, moduleRoots = null }) {
  const roots = moduleRoots ?? moduleRootsOf(workspaceRoot, coreRoot);
  const modules = moduleCandidates(roots);
  const states = new Map();
  if (!modules.length) return states;
  const { folders } = gatePacks({ workspaceRoot, coreRoot, coreVersion: coreVersion ?? readCoreVersion(coreRoot), modules });
  for (const f of folders) if (f.kind === 'contract' && f.idSource === 'manifest') states.set(f.id, { state: f.state, reason: f.reasons?.[0] ?? null });
  return states;
}

/**
 * `lock --write` (contract 1.6): recompute the plan and refuse unless its id is `expectedPlan` and it has no
 * blocker; save the current lock bytes; write the new lock atomically; then check through the gate that
 * every pack the plan called active is active, and put the old bytes back when one is not.
 * `afterWrite` is a test hook called between the write and the check. Returns { ok, code?, message, ... }.
 */
export function writeLock({ adopt = [], remove = [], expectedPlan, afterWrite = null, snapshot = processSnapshot, ...gatherOptions }) {
  const ws = path.resolve(gatherOptions.workspaceRoot);
  return underWriteLock(ws, snapshot, () => writeUnderLock({ ws, adopt, remove, expectedPlan, afterWrite, gatherOptions }));
}

/** The lock a write holds, `.dodd/updates/packs-write.lock`. */
export const writeLockFile = (ws) => path.join(stateDirOf(ws), 'updates', 'packs-write.lock');

function writeUnderLock({ ws, adopt, remove, expectedPlan, afterWrite, gatherOptions }) {
  const txn = pendingTransaction(ws);
  if (txn) return refuse('txn-pending', pendingNotice(txn, ws));
  const { plan, error, gathered } = previewLock({ ...gatherOptions, adopt, remove });
  if (error) return refuse(error.code, error.message);
  if (plan.planId !== expectedPlan) return refuse('plan-changed', 'the plan changed since the preview (a pack, the lock or the flags differ): run dodd packs lock --preview again and confirm the new plan', { planId: plan.planId });
  if (plan.blockers.length) return refuse('blocked', `the plan has blockers; nothing was written:\n${plan.blockers.map((b) => `  ${b.id ?? '-'}: ${b.code}: ${b.message}`).join('\n')}`, { blockers: plan.blockers });
  if (!plan.changed) return { ok: true, code: 'unchanged', message: `${LOCK_FILE_NAME} is already this plan; nothing was written`, planId: plan.planId };

  const lockPath = gathered.lockPath;
  const before = gathered.lock.text; // null when there was no lock
  const saved = savedLockFile(ws);
  writeReceiptAtomic(saved, { schema: 'dodd.lock-write/1', planId: plan.planId, before });
  // Put the old bytes back. When that fails too, say so and where the old bytes are: the lock on disk is the new one.
  const putBack = (code, why, extra) => {
    try {
      if (before === null) fs.rmSync(lockPath, { force: true });
      else writeReceiptAtomic(lockPath, before);
    } catch (e) {
      return refuse('put-back-failed', `${why}, and the previous lock could not be put back (${e.code ?? e.message}). Restore it by hand from "before" in ${saved} (null: delete ${LOCK_FILE_NAME}); see "Writing the lock" in docs/modules-and-packs.md`, { ...extra, saved });
    }
    return refuse(code, `${why}; the previous lock was put back`, extra);
  };
  try {
    writeReceiptAtomic(lockPath, plan.lockText);
    if (afterWrite) afterWrite();
    const states = gateStates(gatherOptions);
    const lost = plan.rows.filter((r) => r.active && states.get(r.id)?.state !== 'active')
      .map((r) => ({ id: r.id, state: states.get(r.id)?.state ?? 'missing', reason: states.get(r.id)?.reason ?? null }));
    if (lost.length) return putBack('not-active', `after the write, ${lost.map((l) => `'${l.id}' is ${l.state}${l.reason ? ` (${l.reason.code})` : ''}`).join(', ')}`, { lost, planId: plan.planId });
  } catch (e) {
    return putBack('write-failed', `the lock could not be written or checked (${e.code ?? e.message})`, { planId: plan.planId });
  }
  const counts = plan.rows.reduce((m, r) => ({ ...m, [r.action]: (m[r.action] ?? 0) + 1 }), {});
  return { ok: true, code: 'written', message: `wrote ${LOCK_FILE_NAME} (${Object.entries(counts).map(([a, n]) => `${n} ${a}`).join(', ') || 'no packs'}); the previous bytes are saved for this one write`, planId: plan.planId };
}

// ------------------------------------------------------------------ trust in repositories outside Dodd-Zone

/** Ids that belong to Dodd-Zone packs here: the catalog's, every release the lock pins and every installed release. */
function doddZoneIds(g) {
  const pins = g.lock.parsed?.ok ? [...g.lock.parsed.lock.packs].filter(([, e]) => e.origin === 'release').map(([id]) => id) : [];
  return new Set([...reservedPackIds(), ...pins, ...g.packs.filter((p) => p.provenance?.ok).map((p) => p.id)]);
}

/**
 * `trust <owner>/<repo>`: read the repository and plan its record. With `expectedPlan`, everything is read again
 * and the record is written only when the plan is still that one. Returns the plan with its `facts`, or a refusal.
 */
export async function trustRepository({ repository, url = null, expectedPlan = null, snapshot = processSnapshot, ...options }) {
  const ws = path.resolve(options.workspaceRoot);
  const coreRoot = options.coreRoot ?? SELF_CORE;
  const { exec, fetchImpl, attest, token, env } = options;
  const read = await readRepository({ repository, url, coreRoot, coreVersion: options.coreVersion ?? readCoreVersion(coreRoot), exec, fetchImpl, attest, token, env });
  if (!read.ok) return read;
  const { facts } = read;
  const plan = () => {
    const g = gatherPacks(options);
    const installed = g.packs.filter((p) => p.id === facts.id).map((p) => ({ version: p.version && clean(p.version, 40), ...copyOrigin(p.dir, facts.repository, { exec }) }));
    return planTrust({ trust: readTrust(ws), facts, reserved: doddZoneIds(g), installed });
  };
  if (expectedPlan === null) return { ...plan(), facts };
  return underWriteLock(ws, snapshot, () => {
    const p = plan();
    if (!p.ok) return p;
    if (p.planId !== expectedPlan) return refuse('plan-changed', `the repository, ${TRUST_FILE_NAME}, an installed copy or your sign-in changed since the preview: run dodd packs trust ${repository} again and look at the new plan`, { planId: p.planId });
    if (p.action !== 'keep') writeTrust(ws, p.records(new Date().toISOString()));
    return { ...p, facts };
  });
}

/** Turn an installed pack off in the private .dodd/machine.yaml, through the writer the dashboard's switch uses. */
async function switchOff(ws, id) {
  const { tsImport } = createRequire(path.join(SELF_CORE, 'packages', 'job-config', 'package.json'))('tsx/esm/api');
  const registry = await tsImport(new URL('../../packages/core-lib/src/project-identity.ts', import.meta.url).href, import.meta.url);
  const now = registry.readMachineRegistry(ws);
  registry.writeMachineRegistry(ws, { ...now.registry, packOverrides: { ...now.registry.packOverrides, [id]: { enabled: false } } }, now.revision);
}

/** `untrust <id>`: take the record away, then with `stop` switch the pack off. The record goes first: a switch that fails must not keep the trust. */
export async function untrustPack({ id, stop = false, snapshot = processSnapshot, ...options }) {
  const ws = path.resolve(options.workspaceRoot);
  const r = underWriteLock(ws, snapshot, () => {
    const trust = readTrust(ws, { toRemove: true });
    if (!trust.ok) return refuse('trust-invalid', `${brokenTrustText(trust)}. Fix it or move it aside`);
    const record = trust.records.get(id);
    if (!record) return refuse('not-trusted', 'no repository is trusted for a pack with that id');
    trust.records.delete(id);
    writeTrust(ws, trust.records, { toRemove: true });
    return { ok: true, code: 'untrusted', id, message: `${record.repository} is no longer trusted for the pack '${id}'. An installed copy keeps running as it is and gets no updates from there.` };
  });
  if (!r.ok || !stop) return r;
  const state = gateStates({ ...options, workspaceRoot: ws, coreRoot: options.coreRoot ?? SELF_CORE }).get(id)?.state;
  if (!state) return { ...r, stopped: false, message: `${r.message}\nThe pack '${id}' is not installed here, so there is nothing to switch off.` };
  if (state !== 'disabled') {
    try {
      await switchOff(ws, id);
    } catch (e) {
      return refuse('stop-failed', `${r.message}\nThe pack could not be switched off (${e.message}). Switch it off on the dashboard: System > Versions and updates, the pack's switch`, { id });
    }
  }
  return { ...r, stopped: true, message: `${r.message}\nThe pack '${id}' is switched off. What it runs right now keeps running until the next Dodd start.` };
}

// ------------------------------------------------------------------ output

const CHANGELOG_TEXT = { steps: 'with upgrade steps', 'no-steps': 'without upgrade steps' };
const COPY_TEXT = {
  repository: () => 'its Git origin is this repository',
  elsewhere: (c) => `from another place (${c.where}). Trust in this repository says nothing about that copy`,
  unknown: () => 'where it is from is not checked, because it has no Git origin of its own that Dodd can read',
};
const ATTESTED_TEXT = { verified: 'yes: GitHub Actions built its release file from this commit', missing: 'no', 'not-checked': 'not checked' };

function printTrust(p, flags, out) {
  const { facts: f } = p;
  const { about: a } = f;
  const since = p.since && dayOf(p.since);
  const gone = p.gone.length ? `${p.gone.join(', ')}: the repository has no such tag any more, so Dodd cannot compare it. It keeps the commit it saw` : null;
  if (p.action === 'keep') return out(`${f.repository} is already trusted for the pack '${p.id}', since ${since}${gone ? '' : ', and its releases still match'}. Nothing to write.${gone ? `\nReleases gone: ${gone}.` : ''}`);
  const row = (name, text) => out(`  ${name.padEnd(12)}${text}`);
  out(p.action === 'add' ? `Trust ${f.repository} for the pack '${p.id}'?\n` : `Update the trust record of ${f.repository} for the pack '${p.id}'? It is trusted since ${since}.\n`);
  if (p.changes.length) row('Changes', p.changes.join('; '));
  if (gone) row('Gone', gone);
  row('Repository', `github.com/${f.repository}, ${a.private ? 'private' : 'public'}, GitHub ID ${f.repositoryId}`);
  row('Pack', `${p.id}${a.label ? `, "${a.label}"` : ''}${a.description ? `: ${a.description}` : ''}`);
  row('Author', a.author);
  row('Release', `v${f.version}, commit ${f.commit.slice(0, 12)}${a.skipped.length ? `. Newer ones do not run on this core: ${a.skipped.slice(0, 3).join('; ')}` : ''}`);
  for (const c of p.installed) row('Installed', `${c.version ? `v${c.version}` : 'without a version'}, ${COPY_TEXT[c.from](c)}`);
  row('Adds', a.adds.join('; ') || 'nothing it declares');
  row('Asks for', a.asks.join('; ') || 'nothing');
  row('Licence', a.licence ?? 'none found');
  row('Changelog', a.changelog === 'missing' ? `missing: the release has no changelog/${f.version}.md` : `changelog/${f.version}.md, ${CHANGELOG_TEXT[a.changelog]}`);
  row('Attested', `${ATTESTED_TEXT[f.attestation.state]}${f.attestation.reason ? ` (${f.attestation.reason})` : ''}`);
  row('Packages', a.packages ? `${a.packages}, from its own pnpm-lock.yaml` : 'none');
  out('\nA pack is code that runs with your rights. It can read your workspace, your files and your credentials.\n'
    + 'Trust is for this one pack from this one repository. Nothing is installed now.\n'
    + 'This version of Dodd records the trust and shows it. Updates from the repository come with a later version.\n');
  out(`Plan ${p.planId}\nRecord it: dodd packs trust ${f.repository}${flags} --write --expected-plan ${p.planId}`);
}

const ACTION_TEXT = {
  'add-release': 'add (release)', 'add-adopted': 'add (adopted)', update: 'update', keep: 'keep', 'needs-adoption': 'needs adoption',
  'unpinned-legacy': 'not pinnable', carry: 'carry', remove: 'remove', blocked: 'blocked',
};

export function statusReport(g, trust) {
  const pins = g.lock.parsed?.ok ? g.lock.parsed.lock.packs : new Map();
  // By folder, because two folders can claim one id. A copy from another place is no community pack, and says so in `trustNote`.
  const copies = new Map(trust.packs.flatMap((t) => t.copies.filter((c) => c.from !== 'dodd-zone').map((c) => [c.dir, { ...c, repository: t.repository, trustedOn: t.trustedOn }])));
  const communityOf = (c) => (c && c.from !== 'elsewhere' ? { repository: c.repository, trustedOn: c.trustedOn, from: c.from } : null);
  return {
    lock: { present: g.lock.present, valid: g.lock.parsed ? g.lock.parsed.ok : null, schema: g.lock.parsed?.lock?.schema ?? null, pins: pins.size },
    rootProblems: g.rootProblems ?? [],
    packs: g.packs.map((p) => {
      const pin = pins.get(p.id);
      return {
        id: p.id, kind: p.kind, version: p.version, state: p.state, held: p.held, reasons: p.reasons.map((r) => r.code),
        modules: p.modules, pinned: pin ? { version: pin.version, origin: pin.origin } : null,
        release: p.provenance ? (p.provenance.ok ? { ok: true, source: p.provenance.source, repo: p.provenance.repo } : { ok: false, code: p.provenance.code }) : null,
        community: communityOf(copies.get(p.dir)), trustNote: copies.get(p.dir)?.text ?? null,
      };
    }),
    notPinnedHere: [...pins.keys()].filter((id) => !g.packs.some((p) => p.id === id)).sort(),
    trust,
  };
}

function printStatus(r, out) {
  out(r.lock.present ? `Lock: ${LOCK_FILE_NAME} (${r.lock.valid ? `${r.lock.schema}, ${r.lock.pins} pin(s)` : 'invalid'})` : `Lock: none (dodd packs lock --preview plans the first one)`);
  for (const problem of r.rootProblems) out(problem);
  if (!r.packs.length && !r.rootProblems.length) out('No pack folders in moduleRoots.');
  const line = (p) => {
    const release = !p.release ? 'no contract manifest' : p.release.ok ? `release of ${p.release.source}/${p.release.repo}` : `not a verified release (${p.release.code})`;
    const pin = p.pinned ? `pinned ${p.pinned.version} (${p.pinned.origin})` : 'not pinned';
    return `  ${p.id} ${p.version ?? ''}  ${p.held ? `held: ${p.state}${p.reasons.length ? ` (${p.reasons.join(', ')})` : ''}` : p.state}; ${pin}; ${release}`;
  };
  const row = (p) => `${line(p)}${p.trustNote ? `; ${p.trustNote}` : ''}`;
  for (const p of r.packs) if (!p.community) out(row(p));
  for (const id of r.notPinnedHere) out(`  ${id}: pinned, not installed here (carried)`);
  if (r.trust.problem) out(`Trust: ${r.trust.problem}`);
  if (r.trust.packs.length) out('Community packs, each with the repository you trust for it:');
  for (const t of r.trust.packs) {
    const here = r.packs.filter((p) => p.id === t.id && p.community);
    for (const p of here) out(row(p));
    if (!here.length) out(`  ${t.id}: ${t.text}`);
  }
}

function printPlan(plan, flags, out) {
  for (const r of plan.rows) {
    const detail = r.message ? `: ${r.message}` : r.warning ? ` (warning: ${r.warning.message})` : r.changes?.length ? `: ${r.changes.join('; ')}` : '';
    out(`  ${(ACTION_TEXT[r.action] ?? r.action).padEnd(15)} ${r.id} ${r.version ?? ''}${r.pinned && r.pinned !== r.version ? ` (pinned ${r.pinned})` : ''}${detail}`);
    if (r.artifact) out(`  ${''.padEnd(15)} folder ${r.folder}, modules ${r.modules.join(', ') || 'none'}, ${r.files ?? '?'} covered file(s), sha256 ${r.artifact.digest}, ${r.artifact.bytes} bytes`);
  }
  if (!plan.rows.length) out('  (no packs and no pins)');
  if (plan.blockers.length) {
    out('Blockers (the write refuses until each is fixed):');
    for (const b of plan.blockers) out(`  ${b.id ?? '-'}: ${b.code}: ${b.message}`);
  }
  out(plan.changed ? `Plan ${plan.planId}` : `Plan ${plan.planId} (the lock is already this)`);
  if (!plan.blockers.length && plan.changed) out(`Write it: dodd packs lock --write --expected-plan ${plan.planId}${flags}`);
}

// ------------------------------------------------------------------ command line

function parseArgs(argv) {
  const o = { cmd: argv[0], ws: null, core: null, json: false, preview: false, write: false, expectedPlan: null, whatIf: null, yes: false, stop: false, url: null, port: null, adopt: [], remove: [], rest: [] };
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i];
    const value = () => {
      const v = argv[++i];
      if (!v || v.startsWith('--')) throw new Error(`${a} needs a value`);
      return v;
    };
    if (a === '--ws') o.ws = value();
    else if (a === '--core') o.core = value();
    else if (a === '--json') o.json = true;
    else if (a === '--preview') o.preview = true;
    else if (a === '--write') o.write = true;
    else if (a === '--expected-plan') o.expectedPlan = value();
    else if (a === '--what-if') o.whatIf = value();
    else if (a === '--yes') o.yes = true;
    else if (a === '--stop') o.stop = true;
    else if (a === '--url') o.url = value();
    else if (a === '--port') {
      const v = value();
      if (!/^\d+$/.test(v) || Number(v) < 1 || Number(v) > 65535) throw new Error(`--port ${v}: a port number from 1 to 65535`);
      o.port = Number(v);
    }
    else if (a === '--adopt') o.adopt.push(value());
    else if (a === '--remove') o.remove.push(value());
    else o.rest.push(a);
  }
  return o;
}

const USAGE = 'usage: dodd packs status [--json]\n       dodd packs lock --preview [--json] [--adopt <id>@<hash>]... [--remove <id>]...\n' +
  '       dodd packs lock --write --expected-plan <planId> [--json] [--adopt <id>@<hash>]... [--remove <id>]...\n' +
  '       dodd packs check [--what-if <file>] [--json]\n       dodd packs add <path> [--yes]\n       dodd packs install <id> [--url <clone url>] [--yes]\n' +
  '       dodd packs trust <owner>/<repo> [--url <clone url>] [--write --expected-plan <planId>] [--json]\n       dodd packs untrust <id> [--stop] [--json]';

export async function main(argv, { out = console.log, err = console.error, env = process.env, ...testOptions } = {}) {
  let o;
  try {
    o = parseArgs(argv);
  } catch (e) {
    err(`${e.message}\n${USAGE}`);
    return 2;
  }
  const moving = ['add', 'install'].includes(o.cmd);
  const trusting = ['trust', 'untrust'].includes(o.cmd);
  if (!['status', 'lock', 'check'].includes(o.cmd) && !moving && !trusting || o.rest.length !== (moving || trusting ? 1 : 0) || (o.yes && !moving) || (o.url && !moving && o.cmd !== 'trust') || (o.stop && o.cmd !== 'untrust')
    || (o.cmd === 'lock' && o.preview === o.write) || (o.cmd !== 'lock' && (o.preview || (o.write && o.cmd !== 'trust'))) || (o.cmd === 'trust' && o.write !== (o.expectedPlan !== null)) || (o.whatIf && o.cmd !== 'check')) {
    err(USAGE);
    return 2;
  }
  const ws = o.ws ?? env.DODD_HOME;
  if (!ws || !fs.existsSync(ws)) {
    err('A workspace is required: --ws <workspace> (or DODD_HOME).');
    return 2;
  }
  const options = { workspaceRoot: path.resolve(ws), coreRoot: path.resolve(o.core ?? env.DODD_CORE ?? SELF_CORE), ...testOptions };
  if (moving) return moveCommand(o, options, { out, err, env });
  if (trusting) {
    const r = o.cmd === 'trust' ? await trustRepository({ env, ...options, repository: o.rest[0], url: o.url, expectedPlan: o.expectedPlan }) : await untrustPack({ ...options, id: o.rest[0], stop: o.stop });
    if (o.json) out(JSON.stringify(r, null, 2));
    else if (!r.ok) err(`${r.code}: ${r.message}`);
    else if (o.cmd === 'untrust') out(r.message);
    else if (o.write && r.action !== 'keep') out(`Trusted ${r.facts.repository} for the pack '${r.id}'. Nothing was installed.`);
    else printTrust(r, o.url ? ` --url ${o.url}` : '', out);
    return r.ok ? 0 : 1;
  }
  if (o.cmd === 'check') {
    let whatIf = {};
    if (o.whatIf) {
      try { whatIf = JSON.parse(fs.readFileSync(o.whatIf, 'utf8')); } catch (e) { err(`--what-if: ${e.message}`); return 2; }
    }
    const r = await checkPacks({ ws: options.workspaceRoot, coreVersion: whatIf.coreVersion ?? null, lockFile: whatIf.lockFile ?? null, roots: whatIf.roots ?? {} });
    if (o.json) out(JSON.stringify(r, null, 2));
    else for (const p of r.packs) out(`  ${p.id} ${p.version ?? ''}  ${p.state}${p.reasons.length ? ` (${p.reasons.join(', ')})` : ''}`);
    return 0;
  }
  if (o.cmd === 'status') {
    const g = gatherPacks(options);
    const r = statusReport(g, trustView(options.workspaceRoot, g.packs, { exec: options.exec }));
    if (o.json) out(JSON.stringify(r, null, 2));
    else printStatus(r, out);
    return 0;
  }
  if (o.write) {
    if (!o.expectedPlan) {
      err('lock --write needs --expected-plan <planId>: run dodd packs lock --preview first and confirm its plan.');
      return 2;
    }
    const r = writeLock({ ...options, adopt: o.adopt, remove: o.remove, expectedPlan: o.expectedPlan });
    if (o.json) out(JSON.stringify(r, null, 2));
    else (r.ok ? out : err)(r.message);
    return r.ok ? 0 : 1;
  }
  const { plan, error } = previewLock({ ...options, adopt: o.adopt, remove: o.remove });
  if (error) {
    if (o.json) out(JSON.stringify({ error }, null, 2));
    else err(error.message);
    return 1;
  }
  const flags = [...o.adopt.map((x) => ` --adopt ${x}`), ...o.remove.map((x) => ` --remove ${x}`)].join('');
  if (o.json) out(JSON.stringify({ planId: plan.planId, changed: plan.changed, rows: plan.rows, blockers: plan.blockers, lockText: plan.lockText }, null, 2));
  else printPlan(plan, flags, out);
  return 0;
}

/** Fold a path for comparison: its real path when it exists, resolved, without a trailing separator; lower case on Windows. */
function fold(p) {
  let r = path.resolve(p);
  try { r = fs.realpathSync.native(r); } catch { /* not there */ }
  r = r.replace(/[\\/]+$/, '');
  return process.platform === 'win32' ? r.toLowerCase() : r;
}

/**
 * Why a listener on `port` stops `add` or `install` in the org `org`, or null. The dashboard runs from the pack
 * folders, so a dashboard of any workspace in this org blocks (its /api/workspace-config names the workspace),
 * and so does a listener that does not say which workspace it serves. A dashboard of another org's workspace
 * does not: a second install beside a running one can install its packs.
 */
export async function dashboardBlocks({ port, org, fetchImpl = globalThis.fetch, claimed = claimedDashboard }) {
  // A dashboard of a workspace in this org on any port (a second install moved with --port, or one still building
  // before it listens): its launcher's claim.
  const elsewhere = claimed(org, port);
  if (elsewhere) return `the dashboard of ${elsewhere.ws} listens on port ${elsewhere.port}: stop it first (it runs from the pack folders); nothing changed`;
  const busy = await new Promise((resolve) => { const s = net.connect(port, '127.0.0.1'); s.once('connect', () => { s.destroy(); resolve(true); }); s.once('error', () => resolve(false)); });
  if (!busy) return null;
  let served = null;
  try {
    const res = await fetchImpl(`http://127.0.0.1:${port}/api/workspace-config`, { redirect: 'error', signal: AbortSignal.timeout(2500) });
    const config = res.ok ? (await res.json())?.path : null;
    if (typeof config === 'string' && path.isAbsolute(config) && /^dodd\.config\.yaml$/i.test(path.basename(config))) served = path.dirname(config);
  } catch { /* not a Dodd dashboard, or it did not answer */ }
  if (!served) return `something listens on port ${port} and does not say which workspace it serves: stop it first (a dashboard runs from the pack folders); nothing changed`;
  if (fold(path.dirname(served)) !== fold(org)) return null;
  return `the dashboard of ${served} listens on port ${port}: stop it first (it runs from the pack folders); nothing changed`;
}

/** The first workspace folder of `org` with a live launcher claim, on any port (one still building before it listens
 *  included): { ws, port }, or null. */
export function claimedDashboard(org) {
  let entries = [];
  try { entries = fs.readdirSync(org, { withFileTypes: true }); } catch { return null; }
  for (const e of entries) {
    if (!e.isDirectory() || ['versions', 'packages', 'dodd-core'].includes(e.name)) continue;
    const ws = path.join(org, e.name);
    if (!['dodd.config.yaml', 'jarvis.config.yaml'].some((c) => fs.existsSync(path.join(ws, c)))) continue;
    let other = null;
    // Port 0 is never a claim's own port, so any live claim is named.
    try { other = conflictingDashboardPort(ws, 0); } catch { /* no claim to read */ }
    if (other !== null) return { ws, port: other };
  }
  return null;
}

/** `add` and `install`: preview, then with --yes the move (one update transaction of kind install). */
async function moveCommand(o, options, { out, err, env = process.env }) {
  const coreRoot = options.coreRoot;
  const coreVersion = readCoreVersion(coreRoot);
  const plan = o.cmd === 'add' ? planAdd({ coreRoot, dir: path.resolve(o.rest[0]), ...(options.sources ? { sources: options.sources } : {}) })
    : planInstall({ coreRoot, coreVersion, id: o.rest[0], url: o.url, preview: !o.yes, ...(options.sources ? { sources: options.sources } : {}) });
  if (!plan.ok) { err(`${plan.code}: ${plan.message}`); return 1; }
  out(`${o.cmd === 'add' ? 'Register' : 'Install'} ${plan.repo} ${plan.version} (pack '${plan.id}') at ${path.join(plan.root, `${plan.repo}@${plan.version}`)}`);
  out(plan.oldDir ? `  ${plan.oldDir} becomes a link; the folder there is kept as ${plan.repo}@${plan.oldVersion}-legacy` : '  a fresh install: nothing is replaced');
  if (plan.kind === 'install' && !plan.oldDir) out('  its modules folder is added to moduleRoots in dodd.config.yaml');
  // A preview, or a refusal before the move, keeps no store the plan cloned.
  if (!o.yes) { out(`Nothing changed. Run again with --yes.${discardPlan(plan)}`); return 0; }
  let port;
  try { port = o.port ?? parseLaunchPort([], env).port; } catch { err(`DODD_DASHBOARD_PORT ${env.DODD_DASHBOARD_PORT}: a port number from 1 to 65535${discardPlan(plan)}`); return 2; }
  const blocked = await dashboardBlocks({ port, org: plan.org });
  if (blocked) { err(`${blocked}${discardPlan(plan)}`); return 1; }
  const r = await applyMove(plan, { ws: options.workspaceRoot, coreRoot, coreVersion, install: installRelease, ...(options.sources ? { sources: options.sources } : {}), ...(options.fault ? { fault: options.fault } : {}) });
  if (!r.ok) { err(`${r.code}: ${r.message}`); return 1; }
  out(r.message);
  if (r.moduleRoot && fs.existsSync(path.join(r.dir, 'modules'))) {
    try {
      if (addModuleRoot(coreRoot, options.workspaceRoot, r.moduleRoot)) out(`Added ${r.moduleRoot} to moduleRoots in the workspace's dodd.config.yaml.`);
    } catch (e) {
      const why = e.failed === 'form' ? "Dodd can't change this form of moduleRoots in dodd.config.yaml" : `dodd.config.yaml could not be ${e.failed ?? 'read'}`;
      out(`${why}, so it was not changed. Add this entry to moduleRoots; if it is empty or [], replace it:\nmoduleRoots:\n  - ${r.moduleRoot}`);
    }
  }
  return 0;
}

if (isMainModule(import.meta.url)) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (e) => { console.error(`packs: ${e.message}`); process.exitCode = 1; });
}
