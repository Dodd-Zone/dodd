// The pack lock planner (E3, contract 1.6): from the current lock and what is installed, the lock that
// `dodd packs lock --write` would write, one row per pack saying why, and the blockers that stop a write.
// Pure: data in, data out. ops/scripts/packs.mjs gathers the input (gate folders, installed identity,
// release provenance) and does the writing.
//
// planLock({ current, packs, adopt, remove, allowStopped?, sources? }) -> { rows, blockers, lock, lockText, planId }
//   current  the parsed lock ({ schema, packs: Map }) or null; `current.text`, when given, is its exact bytes
//   packs    one per gate folder (the core excluded): { id, kind, idSource, dir, version, modules, held,
//            reasons, identity, identityProblem, provenance }, plus optional `fileCount` (files the identity covers)
//   adopt    pack ids the owner confirmed by hash (`--adopt <id>`, one per pack)
//   remove   pack ids whose pin goes (`--remove <id>`): only for a pack not installed here
//   allowStopped  pack ids that may stay installed and held outside the core's range (upgrade.mjs --allow-stopped).
//            The pin names the installed bytes, not whether they run, so such a pack keeps its pin
//
// Row actions: add-release, add-adopted, update, keep, needs-adoption, unpinned-legacy, carry, remove, blocked.
// `active` on a row is true when the pack should be active once the lock is written: the write puts the old
// bytes back when such a pack is not. Rows are sorted by id (then folder), with no timestamps, so the same
// input gives the same bytes. `planId` covers the lock text and every input that decided it.
//
// Selftest: node ops/scripts/pack-lock-plan.selftest.mjs

import { createHash } from 'node:crypto';
import { LOCAL_SOURCE, PACKS_LOCK_SCHEMA, TRUSTED_SOURCES, stringifyPacksLock } from '../../../packages/core-lib/src/pack-host.mjs';

/** Reasons the gate gives only because the lock does not pin these bytes yet: the write is what fixes them. */
export const LOCK_REASONS = Object.freeze(['not-locked', 'lock-version-mismatch', 'artifact-mismatch', 'artifact-unverified']);
/** Reasons that hold a pack without making it unsafe to pin: the owner turned it off, or a dependency is off. */
const PASSIVE_REASONS = Object.freeze([...LOCK_REASONS, 'disabled', 'dependency-unavailable']);

/** What may hold a pack the owner lets stop. It does not move, so a LOCK_REASON is a fault that no write should cover up. */
const STOPPED_REASONS = Object.freeze(['core-out-of-range', 'dependency-unavailable', 'disabled']);

const sameArtifact = (a, b) => !!a && !!b && a.algorithm === b.algorithm && a.digest === b.digest && a.bytes === b.bytes;
const sameList = (a = [], b = []) => a.length === b.length && a.every((x, i) => x === b[i]);
const sameEntry = (a, b) => a.version === b.version && a.source === b.source && a.repo === b.repo && a.commit === b.commit
  && a.origin === b.origin && sameList(a.modules, b.modules) && sameArtifact(a.artifact, b.artifact) && (a.enabled === false) === (b.enabled === false);
const sortedUnique = (xs) => [...new Set((xs ?? []).filter((x) => typeof x === 'string' && x))].sort();
const byIdThenDir = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : String(a.dir) < String(b.dir) ? -1 : String(a.dir) > String(b.dir) ? 1 : 0);

export function planLock({ current = null, packs = [], adopt = [], remove = [], allowStopped = [], sources = TRUSTED_SOURCES }) {
  const pinned = current?.packs ?? new Map();
  // `--adopt <id>@<sha256 prefix>` (owner decision Q70): the owner confirms the hash they were shown, 8 to 64 hex digits.
  const adoptOf = new Map();
  const badAdopt = [];
  for (const a of sortedUnique(adopt)) {
    const m = /^([^@\s]+)(?:@([0-9a-fA-F]{8,64}))?$/.exec(a);
    if (m) adoptOf.set(m[1], m[2]?.toLowerCase() ?? null);
    else badAdopt.push(a);
  }
  const adoptIds = [...adoptOf.keys()].sort();
  const removeIds = sortedUnique(remove);
  const rows = [];
  const blockers = [];
  for (const a of badAdopt) blockers.push({ id: null, code: 'adopt-invalid', message: `--adopt ${a}: write it as <id>@<the first 8 or more hex digits of the sha256 the preview shows>` });
  const next = new Map();
  const installedIds = new Set();
  const block = (row, code, message) => {
    Object.assign(row, { action: 'blocked', code, message });
    blockers.push({ id: row.id, code, message });
  };

  for (const p of [...packs].sort(byIdThenDir)) {
    installedIds.add(p.id);
    const cur = pinned.get(p.id);
    const reasons = p.reasons ?? [];
    const row = { id: p.id, action: null, version: p.version ?? null, kind: p.kind, active: false, ...(cur ? { pinned: cur.version } : {}) };
    rows.push(row);
    const stopped = allowStopped.includes(p.id) && reasons.some((r) => r.code === 'core-out-of-range');
    const hard = reasons.filter((r) => !(stopped ? STOPPED_REASONS : PASSIVE_REASONS).includes(r.code));
    const turnedOff = reasons.some((r) => r.code === 'disabled');

    if (p.kind !== 'contract') {
      // A naming-file or folder-identity pack cannot be pinned: install its converted release.
      if (p.held && hard.length) block(row, hard[0].code, hard[0].message);
      else Object.assign(row, { action: 'unpinned-legacy', message: 'no dodd.pack.yaml contract manifest: it cannot be pinned; install its converted release' });
      continue;
    }
    if (p.idSource === 'damaged') {
      block(row, 'invalid-manifest', reasons[0]?.message ?? 'the pack manifest is invalid');
      continue;
    }
    if (removeIds.includes(p.id)) {
      block(row, 'remove-installed', `'${p.id}' is installed here: --remove is only for a pin whose pack is not installed`);
      continue;
    }
    if (hard.length && !turnedOff) {
      block(row, hard[0].code, hard[0].message);
      continue;
    }
    if (p.identityProblem) {
      block(row, p.identityProblem.code, p.identityProblem.message);
      continue;
    }
    if (!p.identity) {
      block(row, 'identity-unavailable', 'the installed identity cannot be computed: a covered file is missing or unreadable');
      continue;
    }
    const modules = sortedUnique(p.modules);
    // What the owner confirms (contract 1.5, Q70): the folder, the modules, how many files the hash covers, and the hash.
    const shown = { folder: p.dir ? String(p.dir).split(/[\\/]/).filter(Boolean).pop() : null, modules, files: p.fileCount ?? null, artifact: p.identity };
    const confirm = `--adopt ${p.id}@${p.identity.digest.slice(0, 12)}`;
    /** False, with the row blocked, unless --adopt names this pack with a prefix of these bytes' hash. */
    const confirmed = () => {
      const prefix = adoptOf.get(p.id);
      if (prefix && p.identity.digest.startsWith(prefix)) return true;
      Object.assign(row, shown);
      if (!prefix) block(row, 'adopt-needs-hash', `confirm the hash you were shown: ${confirm}`);
      else block(row, 'adopt-hash-mismatch', `the installed bytes hash to sha256 ${p.identity.digest.slice(0, 12)}..., not ${prefix}...: they changed since the preview you confirmed; look at them, then ${confirm}`);
      return false;
    };
    const enabled = cur?.enabled === false ? { enabled: false } : {};
    const prov = p.provenance ?? { ok: false, code: 'not-checked', message: 'release provenance was not checked' };
    let entry;
    const releaseBytesChanged = prov.ok && cur?.origin === 'release' && cur.version === p.version && cur.commit === prov.commit && !sameArtifact(cur.artifact, p.identity);
    if (releaseBytesChanged && !adoptIds.includes(p.id)) {
      // The checkout still verifies, yet the covered bytes differ from the release's pin (a file git does not
      // see, under node_modules/ say). They are not that release: reinstall it, or confirm these bytes.
      Object.assign(row, shown);
      block(row, 'release-bytes-changed', `the installed bytes of '${p.id}' differ from the pinned release v${p.version} at the same commit: reinstall v${p.version} from its tag, or confirm these bytes with ${confirm}`);
      continue;
    }
    if (releaseBytesChanged) {
      if (!confirmed()) continue;
      entry = { version: p.version, source: LOCAL_SOURCE, origin: 'adopted', modules, artifact: p.identity, ...enabled };
    } else if (prov.ok) {
      if (adoptIds.includes(p.id)) {
        block(row, 'adopt-not-needed', `'${p.id}' verifies as release v${p.version} of ${prov.source}/${prov.repo}: drop --adopt ${p.id}`);
        continue;
      }
      entry = { version: p.version, source: prov.source, repo: prov.repo, commit: prov.commit, origin: 'release', modules, artifact: p.identity, ...enabled };
      if (cur?.origin === 'release' && cur.version === p.version && cur.commit !== prov.commit) {
        // The tag moved after it was pinned. Bytes that still match the pin keep it (a warning); re-pinning the same version to other bytes is refused.
        if (!sameArtifact(cur.artifact, p.identity)) {
          block(row, 'tag-moved', `v${p.version} now points at ${prov.commit.slice(0, 12)}, not the pinned ${cur.commit.slice(0, 12)}: a moved tag is not re-pinned`);
          continue;
        }
        entry = { ...cur, modules };
        row.warning = { code: 'tag-moved', message: `v${p.version} now points at ${prov.commit.slice(0, 12)}, not the pinned ${cur.commit.slice(0, 12)}; the pin is kept` };
      }
    } else if (adoptIds.includes(p.id)) {
      if (!confirmed()) continue;
      entry = { version: p.version, source: LOCAL_SOURCE, origin: 'adopted', modules, artifact: p.identity, ...enabled };
    } else if (cur && cur.origin !== 'unknown' && cur.version === p.version && sameArtifact(cur.artifact, p.identity)) {
      // The pinned bytes are still installed: keep the pin. A release whose checkout no longer verifies (say,
      // origin's main is not fetched) keeps it as well; the warning says why.
      entry = { ...cur, modules };
      if (cur.origin === 'release') row.warning = { code: prov.code, message: prov.message };
    } else {
      Object.assign(row, { action: 'needs-adoption', code: prov.code, message: `${prov.message}. To pin these bytes as they are, confirm their hash: ${confirm}`, ...shown });
      blockers.push({ id: p.id, code: 'needs-adoption', message: `'${p.id}' is not a verified release (${prov.code}): confirm its hash with ${confirm}` });
      continue;
    }
    next.set(p.id, entry);
    row.origin = entry.origin;
    row.action = !cur ? (entry.origin === 'adopted' ? 'add-adopted' : 'add-release') : sameEntry(cur, entry) ? 'keep' : 'update';
    // Every row that pins bytes not pinned before shows them: the hash the owner confirms is the hash written.
    if (row.action === 'add-adopted' || (row.action === 'update' && !sameArtifact(cur.artifact, entry.artifact))) Object.assign(row, shown);
    if (row.action === 'update') {
      // Say what changes, so a re-pin is never silent; new bytes under the same version above all.
      row.changes = [
        ...(cur.version !== entry.version ? [`version ${cur.version} -> ${entry.version}`] : []),
        ...(!sameArtifact(cur.artifact, entry.artifact) ? [cur.version === entry.version ? 'the installed bytes changed under the same version' : 'new bytes'] : []),
        ...(cur.origin !== entry.origin ? [`origin ${cur.origin} -> ${entry.origin}`] : []),
        ...(cur.commit !== entry.commit && cur.origin === entry.origin ? ['commit'] : []),
        ...(!sameList(cur.modules, entry.modules) ? [`modules ${(cur.modules ?? []).join(', ') || 'none'} -> ${entry.modules.join(', ') || 'none'}`] : []),
      ];
    }
    // Active once written: nothing but the lock itself (or nothing at all) holds it now.
    row.active = reasons.every((r) => LOCK_REASONS.includes(r.code));
  }

  // Pins whose pack is not installed here: carried unchanged, or removed on request.
  for (const id of [...pinned.keys()].sort()) {
    if (installedIds.has(id)) continue;
    const cur = pinned.get(id);
    const row = { id, action: null, version: cur.version, kind: 'pin', active: false, pinned: cur.version, origin: cur.origin };
    rows.push(row);
    if (removeIds.includes(id)) {
      row.action = 'remove';
      continue;
    }
    if (cur.origin === 'unknown') {
      block(row, 'unverified-pin', `'${id}' is a ${current.schema} pin with no recorded origin and is not installed here, so it cannot be checked: install it, or drop the pin with --remove ${id}`);
      continue;
    }
    row.action = 'carry';
    next.set(id, cur);
  }
  rows.sort(byIdThenDir);

  for (const id of adoptIds) if (!installedIds.has(id)) blockers.push({ id, code: 'unknown-pack', message: `--adopt ${id}: no installed pack has this id` });
  for (const id of removeIds) if (!installedIds.has(id) && !pinned.has(id)) blockers.push({ id, code: 'unknown-pack', message: `--remove ${id}: the lock has no such pin` });

  const lock = { schema: PACKS_LOCK_SCHEMA, packs: next };
  let lockText = null;
  try {
    lockText = stringifyPacksLock(lock, { sources });
  } catch (e) {
    blockers.push({ id: null, code: 'lock-invalid', message: String(e.message) });
  }
  blockers.sort((a, b) => String(a.id).localeCompare(String(b.id)) || a.code.localeCompare(b.code));

  // Every input that decided the plan, without machine paths: the same workspace state gives the same id.
  const inputs = {
    lockText,
    current: current ? { text: current.text ?? null, entries: [...pinned.entries()].sort(([a], [b]) => (a < b ? -1 : 1)) } : null,
    packs: [...packs].sort(byIdThenDir).map((p) => ({
      id: p.id, kind: p.kind, idSource: p.idSource, version: p.version ?? null, modules: sortedUnique(p.modules), held: !!p.held,
      reasons: (p.reasons ?? []).map((r) => r.code), identity: p.identity ?? null, identityProblem: p.identityProblem?.code ?? null,
      provenance: p.provenance ? { ok: p.provenance.ok, code: p.provenance.code ?? null, source: p.provenance.source ?? null, repo: p.provenance.repo ?? null, commit: p.provenance.commit ?? null } : null,
    })),
    adopt: [...adoptOf].map(([id, h]) => (h ? `${id}@${h}` : id)).concat(badAdopt),
    remove: removeIds,
    allowStopped: sortedUnique(allowStopped),
  };
  const planId = createHash('sha256').update(JSON.stringify(inputs)).digest('hex');
  return { rows, blockers, lock, lockText, planId, changed: lockText !== null && lockText !== (current?.text ?? null) };
}
