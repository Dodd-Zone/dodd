// The owner's trust in pack repositories outside Dodd-Zone: `dodd.packs.trust.json` in the workspace.
//
// One record says: this GitHub repository may offer releases of this one pack. It never installs, pins or loads
// anything, and it is no part of the pack lock: a trusted pack stays `origin: adopted` there, so a core without
// this file runs it as before. Dodd-Zone's own entry stays in code (TRUSTED_SOURCES); no record can add to it,
// change it or replace it.
//
// This is the file's only reader and only writer. A file that is not valid as a whole grants nothing. Its
// errors say where the problem is and never repeat a value from the file: an address may hold a token.
//
// Selftest: node ops/scripts/pack-trust.selftest.mjs

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import catalog from '../../../packages/core-lib/src/pack-catalog.json' with { type: 'json' };
import { LOCK_FILE_NAME, MAX_DOCUMENT_BYTES, TRUSTED_SOURCES, isValidPackId, readPacksLockFile } from '../../../packages/core-lib/src/pack-host.mjs';
import { compareVersions } from '../../../packages/core-lib/src/version.mjs';
import { writeReceiptAtomic } from './update-receipts.mjs';

export const TRUST_FILE_NAME = 'dodd.packs.trust.json';
export const TRUST_SCHEMA = 'dodd.packs.trust/1';

// The same names parseOriginUrl (pack-provenance.mjs) accepts, so a record can always be checked against an origin.
const REPOSITORY = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/(?!.*\.git$)[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/i;
const ACCOUNT = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})(?:\[bot\])?$/;
const VERSION = /^\d+\.\d+\.\d+$/;
const COMMIT = /^[0-9a-f]{40}$/;
const TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/;
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const sameName = (a, b) => a.toLowerCase() === b.toLowerCase();

export const isRepository = (v) => typeof v === 'string' && REPOSITORY.test(v);

/** Whether `<owner>/<repo>` belongs to a source Dodd trusts in code. */
export const isDoddZone = (repository) => Object.values(TRUSTED_SOURCES).some((s) => sameName(s.owner, repository.split('/')[0]));

/** The ids no other pack may use: the core's own, and every pack in the Dodd-Zone catalog. */
export const reservedPackIds = () => new Set(['core', ...Object.keys(catalog.packs)]);

const FIELDS = {
  repository: [isRepository, 'must be <owner>/<repo>, not an address'],
  repositoryId: [(v) => Number.isSafeInteger(v) && v > 0, "must be GitHub's numeric ID of the repository"],
  trustedAt: [(v) => typeof v === 'string' && TIME.test(v) && !Number.isNaN(Date.parse(v)), 'must be a time such as 2026-01-31T12:00:00.000Z'],
  trustedBy: [(v) => v === null || (typeof v === 'string' && ACCOUNT.test(v)), 'must be a GitHub account name or null'],
  attested: [(v) => typeof v === 'boolean', 'must be true or false'],
  releases: [(v) => isObject(v) && Object.entries(v).every(([k, c]) => VERSION.test(k) && typeof c === 'string' && COMMIT.test(c)), 'must map versions x.y.z to 40-character commit ids'],
};

/** How many object keys valid JSON text has. A repeated key counts here and is gone from the parsed value. */
function keysInText(text) {
  let n = 0;
  for (const m of text.matchAll(/"(?:[^"\\]|\\.)*"(\s*:)?/g)) if (m[1]) n++;
  return n;
}
const keysIn = (v) => (v !== null && typeof v === 'object' ? Object.values(v).reduce((n, x) => n + keysIn(x), Array.isArray(v) ? 0 : Object.keys(v).length) : 0);

/** Parse the trust file's text: { ok: true, records: Map(id -> record) } or { ok: false, errors: [text] }. */
export function parseTrust(text) {
  const no = (...errors) => ({ ok: false, errors });
  let doc;
  // JSON.parse's own message quotes the text around the mistake, so it is not passed on.
  try { doc = JSON.parse(text); } catch { return no('it is not valid JSON'); }
  if (!isObject(doc)) return no('it is not a JSON object');
  if (doc.schema !== TRUST_SCHEMA) return no(`its schema is not '${TRUST_SCHEMA}', the only one this core reads`);
  if (keysInText(text) !== keysIn(doc)) return no('a key appears twice in it');
  if (Object.keys(doc).some((k) => k !== 'schema' && k !== 'packs')) return no("it has a key other than 'schema' and 'packs'");
  if (!isObject(doc.packs)) return no("'packs' must map pack ids to records");
  const errors = [];
  const reserved = reservedPackIds();
  const records = new Map();
  Object.entries(doc.packs).forEach(([id, r], i) => {
    const valid = isValidPackId(id);
    const at = valid ? `packs.${id}` : `record ${i + 1} of 'packs'`;
    if (!valid) return errors.push(`${at}: its key is not a pack id`);
    if (reserved.has(id)) return errors.push(`${at}: this id belongs to a Dodd-Zone pack`);
    if (!isObject(r)) return errors.push(`${at}: must be a record`);
    if (Object.keys(r).some((k) => !Object.hasOwn(FIELDS, k))) errors.push(`${at}: has an unknown key`);
    const wrong = Object.entries(FIELDS).filter(([k, [ok]]) => !ok(r[k]));
    for (const [k, [, what]] of wrong) errors.push(`${at}.${k}: ${what}`);
    if (wrong.length) return undefined;
    if (isDoddZone(r.repository)) errors.push(`${at}.repository: names a Dodd-Zone repository, which only Dodd's code can trust`);
    if ([...records.values()].some((x) => sameName(x.repository, r.repository) || x.repositoryId === r.repositoryId)) errors.push(`${at}.repository: is trusted for another pack too; one repository is trusted for one pack`);
    return records.set(id, r);
  });
  return errors.length ? no(...errors) : { ok: true, records };
}

/**
 * Read a workspace's trust file: { present, text, ok, records, errors }. No file is ok and empty. `records` is
 * empty whenever `ok` is false, so a caller that forgets to look at `ok` still trusts nothing.
 */
export function readTrust(workspaceRoot) {
  const file = path.join(workspaceRoot, TRUST_FILE_NAME);
  const broken = (text, errors) => ({ present: true, text, ok: false, records: new Map(), errors });
  let text;
  try {
    const st = fs.lstatSync(file);
    if (!st.isFile()) return broken(null, ['it is not a regular file']);
    if (st.size > MAX_DOCUMENT_BYTES) return broken(null, ['it is too large']);
    text = fs.readFileSync(file, 'utf8');
  } catch (e) {
    return e.code === 'ENOENT' ? { present: false, text: null, ok: true, records: new Map(), errors: [] } : broken(null, [`it cannot be read (${e.code})`]);
  }
  const p = parseTrust(text);
  return p.ok ? { present: true, text, ok: true, records: p.records, errors: [] } : broken(text, p.errors);
}

/** One sentence for a broken file, for every place that shows it. */
export const brokenTrustText = (trust) => `${TRUST_FILE_NAME} is broken, so no repository in it is trusted: ${trust.errors.slice(0, 3).join('; ')}`;

/** The file's text for `records`: sorted ids and versions, fixed key order. Throws when it would not read back. */
export function stringifyTrust(records) {
  const packs = {};
  for (const id of [...records.keys()].sort()) {
    const r = records.get(id);
    packs[id] = Object.fromEntries(Object.keys(FIELDS).map((k) => [k, r[k]]));
    packs[id].releases = Object.fromEntries(Object.entries(r.releases).sort(([a], [b]) => compareVersions(a, b)));
  }
  const text = `${JSON.stringify({ schema: TRUST_SCHEMA, packs }, null, 2)}\n`;
  const back = parseTrust(text);
  if (!back.ok) throw new Error(`not writing an invalid ${TRUST_FILE_NAME}: ${back.errors.join('; ')}`);
  return text;
}

export const writeTrust = (workspaceRoot, records) => writeReceiptAtomic(path.join(workspaceRoot, TRUST_FILE_NAME), stringifyTrust(records));

/** The `sources` table for verifyRelease (pack-provenance.mjs): this one repository and nothing else. */
export function communitySource(repository) {
  const [owner, repo] = repository.split('/');
  return { community: { kind: 'github', host: 'github.com', owner, repo } };
}

/** The calendar day of a record's time on this machine, as 2026-01-31. */
export const dayOf = (time) => new Date(time).toLocaleDateString('sv-SE');

/**
 * What every place shows about trust: `dodd packs status`, doctor and the data for System > Packs. `packs` are the
 * packs installed here, { id, release }: `release` marks a verified Dodd-Zone release. An id that is one, or that the
 * lock pins as one, stays a Dodd-Zone pack's whatever a record says. Types: pack-trust.d.mts.
 */
export function trustView(workspaceRoot, packs) {
  const trust = readTrust(workspaceRoot);
  const pins = readPacksLockFile(path.join(workspaceRoot, LOCK_FILE_NAME)).lock?.packs;
  return {
    present: trust.present, problem: trust.ok ? null : brokenTrustText(trust),
    packs: [...trust.records].map(([id, r]) => {
      const here = packs.filter((p) => p.id === id);
      const used = !here.some((p) => p.release) && pins?.get(id)?.origin !== 'release';
      const day = dayOf(r.trustedAt);
      const text = used ? `Community: ${r.repository}, trusted on ${day}` : `${r.repository} is trusted for this id, but here it is a Dodd-Zone pack's, so the record is not used`;
      return { id, repository: r.repository, trustedOn: day, trustedBy: r.trustedBy, attested: r.attested, installed: here.length > 0, used, text };
    }),
  };
}

const refuse = (code, message) => ({ ok: false, code, message });

/**
 * Why what a repository offers now contradicts its record, or null. `facts` is readRepository's result
 * (pack-trust-read.mjs). Every later use of a trusted repository asks this first.
 */
export function contradiction(id, record, facts) {
  const { repository } = facts;
  if (record.repositoryId !== facts.repositoryId) {
    return refuse('repository-replaced', `${repository} is not the repository you trusted: GitHub's ID for it is ${facts.repositoryId}, and the record says ${record.repositoryId}. It was deleted and made again, or someone else has the name now. `
      + `If you know why and still want it, run dodd packs untrust ${id} and trust it again`);
  }
  const moved = Object.entries(record.releases).find(([v, commit]) => facts.tags[v] && facts.tags[v] !== commit);
  if (moved) {
    const [v, commit] = moved;
    return refuse('release-changed', `v${v} of ${repository} is commit ${facts.tags[v].slice(0, 12)} now, and it was ${commit.slice(0, 12)} when Dodd last saw it. A release never changes after it is out, so nothing from this repository is used. Ask its author what happened`);
  }
  if (record.attested && facts.attestation.state !== 'verified') {
    const what = `v${facts.version} of ${repository}`;
    return facts.attestation.state === 'not-checked'
      ? refuse('attestation-not-checked', `earlier releases of ${repository} were attested by GitHub, and Dodd could not check ${what} (${facts.attestation.reason})`)
      : refuse('attestation-lost', `earlier releases of ${repository} were attested by GitHub, and ${what} is not (${facts.attestation.reason}). It may not come from the author's own build`);
  }
  return null;
}

/**
 * What trusting the repository in `facts` would write. `trust` is readTrust's result, `reserved` the ids that
 * belong to Dodd-Zone packs. Returns a refusal, or { ok: true, action: add | update | keep, id, changes, planId,
 * records(now) }. The plan ID covers the file and every fact, so a change to either gives another one.
 */
export function planTrust({ trust, facts, reserved }) {
  if (!trust.ok) return refuse('trust-invalid', `${brokenTrustText(trust)}. Fix it, or move it aside and trust each repository again`);
  const { id, repository } = facts;
  if (isDoddZone(repository)) return refuse('dodd-zone-repository', `${repository} is a Dodd-Zone repository. Dodd trusts those already, and a trust record cannot change that`);
  if (reserved.has(id)) return refuse('pack-id-reserved', `${repository} calls its pack '${id}', and that id belongs to a Dodd-Zone pack. A pack from outside needs an id of its own`);
  const current = trust.records.get(id) ?? null;
  const other = [...trust.records].find(([x, r]) => x !== id && (sameName(r.repository, repository) || r.repositoryId === facts.repositoryId));
  if (other) return contradiction(...other, facts) ?? refuse('repository-taken', `${repository} is trusted for the pack '${other[0]}', and its release now calls itself '${id}'. One repository is trusted for one pack: run dodd packs untrust ${other[0]} first if you want the change`);
  // The same numeric ID under another name is the same repository, renamed by its owner.
  if (current && !sameName(current.repository, repository) && current.repositoryId !== facts.repositoryId) {
    return refuse('pack-id-taken', `the pack id '${id}' is trusted from ${current.repository}, another repository. Run dodd packs untrust ${id} first if you want to change to ${repository}`);
  }
  const against = current && contradiction(id, current, facts);
  if (against) return against;

  const attested = facts.attestation.state === 'verified';
  const added = Object.keys(facts.releases).filter((v) => !current?.releases[v]);
  const changes = !current ? [] : [
    ...(current.repository === repository ? [] : [`its name was ${current.repository}`]),
    ...(added.length ? [`new releases: ${added.join(', ')}`] : []),
    ...(attested && !current.attested ? ['its releases are attested now'] : []),
  ];
  const record = {
    repository, repositoryId: facts.repositoryId, attested, releases: { ...current?.releases, ...facts.releases },
  };
  // Without the attestation's reason: it can quote a line of gh with a temporary path in it.
  const planId = createHash('sha256').update(JSON.stringify({ file: trust.text, facts: { ...facts, attestation: facts.attestation.state } })).digest('hex');
  return {
    ok: true, action: !current ? 'add' : changes.length ? 'update' : 'keep', id, since: current?.trustedAt ?? null, changes, planId,
    records: (now) => new Map([...trust.records, [id, { ...record, trustedAt: current?.trustedAt ?? now, trustedBy: current ? current.trustedBy : facts.account }]]),
  };
}
