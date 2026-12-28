// Release evidence is a snapshot of the updater's local inputs. Never fetch, install or re-pin.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { coreVersion } from '../../../packages/core-lib/src/version.mjs';
import { parseVersion } from './changelog.mjs';
import { configFileOf } from './legacy-names.mjs';
import { yamlLib } from './migrations.mjs';
import { evidence, gitIn, installedFolder } from './release-flow.mjs';
import { packRepos, releaseTagState } from './releases.mjs';
import { checkTargetPackRanges, selectPackReleases, upgradeRevisions } from './upgrade-launch.mjs';
import { readState, samePath, versionInfo } from './versions.mjs';

const runtime = fileURLToPath(new URL('../../../', import.meta.url));
const missing = 'missing compatible release';
const blocked = 'blocked';
const notChecked = 'not checked';
const safeVersion = v => typeof v === 'string' && parseVersion(v) ? v : '?';

// The installed lock still names the old bytes while inspecting a moving pack.
// The updater verifies the replacement pin during prepare. Never issue one here.
function gateProblem(reasons, repinning) {
  return reasons.find(code => code !== 'core-out-of-range' &&
    !(repinning && ['lock-version-mismatch', 'artifact-mismatch', 'artifact-unverified'].includes(code)));
}

const realDir = dir => {
  try { return fs.realpathSync.native(dir); } catch { return path.resolve(dir); }
};
const within = (parent, dir) => {
  const rel = path.relative(realDir(parent), realDir(dir));
  return rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
};

/** A check that could not be made: a blocked or missing pack stays so and names both. */
function notMade(entry, why) {
  entry.unchecked = true;
  if (entry.status === blocked || entry.status === missing) entry.why = [entry.why, `${notChecked}: ${why}`].filter(Boolean).join('; ');
  else Object.assign(entry, { status: notChecked, why });
}

/** A pack's folder for the check: one inside a checkout is git's, though it has no .git of its own. */
function packFolder(dir) {
  const own = installedFolder(dir);
  if (own.kind !== 'plain') return own;
  const g = gitIn(dir);
  if (g.try('rev-parse', '--show-toplevel') === null) return own;
  const tracked = g.try('ls-files', '--', '.');
  if (tracked === null || g.try('--no-optional-locks', 'status', '--porcelain', '--', '.') === null) return { kind: 'unreadable', why: 'git cannot read its .git' };
  return tracked ? { kind: 'git' } : own;
}

/**
 * Is this difference only a job's own output? As the pack gate has it: *.log files and
 * __pycache__ folders, except in a folder a tool lists (there they can be loaded as code).
 */
function jobOutput(problem, manifest) {
  const rel = /^(.*?)\/? not in the release$/.exec(problem)?.[1];
  if (!manifest || !rel || !(rel.endsWith('.log') || rel.split('/').includes('__pycache__'))) return false;
  return !manifest.contributions.some(c => c.type === 'tool' && (c.files ?? []).some(f => {
    const listed = path.posix.normalize(f).replace(/\/$/, '');
    return listed === '.' || rel === listed || rel.startsWith(`${listed}/`);
  }));
}

/** Why a downloaded pack is not the release it says it is, or null. */
function packDiffers(installed, folder) {
  if (installed?.kind !== 'downloaded') return null;
  if (installed.changed.some(p => !jobOutput(p, folder.manifest))) return 'differs from its downloaded release';
  return installed.version === coreVersion(folder.dir) ? null : 'its manifest and package.json name different versions';
}

/** The configured module folders (the core's own aside) that cannot be listed or hold no module. */
function hollowRoots(ws, prodCore, roots) {
  const hollow = [];
  for (const r of roots) {
    const root = path.resolve(ws, r);
    if (within(prodCore, root)) continue;
    try {
      const entries = fs.readdirSync(root, { withFileTypes: true });
      if (!entries.some(e => e.isDirectory() || e.isSymbolicLink())) hollow.push({ root, listed: true, why: 'its module folder has no module' });
    } catch {
      hollow.push({ root, listed: false, why: 'its module folder cannot be listed' });
    }
  }
  return hollow;
}

/** Name every hollow root that no row stands for, unless its pack is turned off. */
async function addHollow(details, rows, ws, hollow) {
  if (!hollow.length) return;
  const gate = await import('../../../packages/core-lib/src/pack-gate.mjs');
  const overrides = gate.readPackOverrides(ws).overrides;
  let locked = {};
  try { locked = JSON.parse(fs.readFileSync(path.join(ws, 'dodd.packs.lock.json'), 'utf8')).packs ?? {}; } catch { /* no lock */ }
  const seen = new Set();
  for (const { root, listed, why } of hollow) {
    const dir = gate.packDirOf(root) ?? root;
    const named = gate.classifyPackFolder(dir);
    const id = named.manifest?.id ?? named.namingId ?? path.basename(dir);
    if (seen.has(dir) || overrides[id]?.enabled === false || locked[id]?.enabled === false) continue;
    if (rows.some(r => r.enabled === false && r.dir && samePath(r.dir, dir))) continue;
    seen.add(dir);
    const entry = details.find(d => d.dir && samePath(d.dir, dir));
    // A pack with a row and an empty folder was judged; one whose folder cannot be listed was not.
    if (entry) { if (!listed) notMade(entry, why); continue; }
    details.push({ id, status: notChecked, version: coreVersion(dir), selected: null, source: installedFolder(dir).kind === 'downloaded' ? 'downloaded release' : 'installed', why, unchecked: true });
  }
}

/** ref is the checked stage HEAD on a dry run, the release commit otherwise. */
export async function releasePackEvidence({ ws, prodCore, target, ref, log = () => {} }) {
  const check = 'pack compatibility';
  const candidate = `core v${target} at ${ref}`;
  const absent = why => evidence(check, 'skipped', `${candidate}: absent (${why})`);
  const unchecked = why => evidence(check, 'unchecked', `${candidate}: not checked (${why})`);
  if (!prodCore) return absent('prod plan skipped');
  const core = installedFolder(prodCore);
  if (core.kind === 'absent') return absent('prod plan skipped');
  if (core.why) return unchecked(`core: ${core.why}`);
  if (!ws || !fs.existsSync(configFileOf(ws))) return absent('no workspace configuration');

  try {
    const yaml = yamlLib(runtime);
    const roots = yaml.parse(fs.readFileSync(configFileOf(ws), 'utf8'))?.moduleRoots ?? [];
    const gone = Array.isArray(roots) ? roots.filter(r => typeof r !== 'string' || !r || !fs.existsSync(path.resolve(ws, r))) : [roots];
    if (gone.length) {
      for (const r of gone) log(`  module root ${JSON.stringify(r)} is invalid or missing`);
      return unchecked('packs: invalid or missing module root');
    }
    const repos = packRepos(ws, yaml).map(({ name, dir }) => ({
      name, dir, current: coreVersion(dir), tags: releaseTagState(dir).tags,
    }));
    const { rows, problems, pins } = await selectPackReleases(ws, repos, { target });
    const layout = versionInfo(prodCore);
    const versions = layout && { root: layout.root, repos: readState(layout.root).repos };
    for (const row of rows) {
      repos.find(p => p.dir === row.dir).target = row.target;
      if (row.target && pins.has(row.id) && !versions) problems.push({ pack: row.id, code: 'lock-needs-layout' });
      if (row.target && versions && !versions.repos[row.name]) problems.push({ pack: row.id, code: 'not-in-layout' });
    }

    // Resolve real pack tag commits (including the versions store check). Only the core
    // version is prospective. Never pass a made-up tag or revision to the updater.
    // A downloaded core has no git: its commit is the one its manifest names.
    const plan = upgradeRevisions({ name: 'core', dir: prodCore, current: coreVersion(prodCore), head: core.commit }, repos, versions);
    plan.core.target = target;
    const folders = new Map();
    const ranges = await checkTargetPackRanges(ws, plan, {
      inspectInstalled: true,
      onFolder: (f, enabled) => { if (f.kind !== 'core' && enabled) folders.set(f.id, f); },
    });
    // A pack outside Git has no release-selection row, but the gate still checks it.
    for (const f of folders.values()) {
      if (!rows.some(r => r.id === f.id)) rows.push({
        id: f.id, current: f.version, range: f.manifest?.host.core, enabled: true,
      });
    }
    const details = [];
    for (const row of rows) {
      const folder = folders.get(row.id);
      const reasons = folder?.reasons.map(r => r.code) ?? [];
      if (!row.enabled || reasons.includes('disabled')) continue;
      const failure = problems.find(p => p.pack === row.id);
      const rejected = failure?.code === 'pack-incompatible';
      const pin = pins.get(row.id);
      // A downloaded pack has no tags to select from: what is installed is checked against its manifest.
      // The installed folder, not the scratch copy of a newer release that the gate looked at.
      const installed = folder ? packFolder(row.dir ?? folder.dir) : null;
      const source = row.adopted ? 'adopted pin' : row.target ? `local tag v${row.target}`
        : installed?.kind === 'downloaded' ? 'downloaded release' : 'installed';
      const selected = rejected && !row.adopted ? null : row.target ?? row.current;
      const conflict = pin && pin !== row.current ? 'lock-version-mismatch' : gateProblem(reasons, pin && row.target && versions);
      let why = conflict ?? failure?.code ?? ranges.problems.find(p => p.pack === row.id)?.code;
      let status = 'ready';
      if (rejected && !row.adopted && !conflict && reasons.includes('core-out-of-range')) status = missing;
      else if (why) status = blocked;
      else if (!row.range || !folder || !parseVersion(selected)) status = 'unverified';
      const differs = packDiffers(installed, folder);
      if (differs && status !== blocked) {
        status = blocked;
        why = differs;
      }
      const entry = { id: row.id, dir: row.dir ?? folder?.dir, status, version: row.current, selected, source, range: row.range, why };
      // Plain or unreadable: nothing says which release it is.
      if (installed?.why) notMade(entry, installed.why);
      details.push(entry);
    }
    await addHollow(details, rows, ws, hollowRoots(ws, prodCore, roots));

    if (!details.length) return absent('no enabled packs');
    const status = [blocked, missing, notChecked, 'unverified', 'ready'].find(s => details.some(d => d.status === s));
    const result = { ready: 'ok', unverified: 'info', [notChecked]: 'unchecked' }[status] ?? 'failed';
    const summary = `${candidate}: ${status} (local tags only)`;
    // Never quote private pack names, paths, remotes or raw diagnostics in the PR.
    const lines = details.map(({ id, status, version, selected, source, range, why }, i) => {
      const tested = typeof range === 'string' && /^[0-9.v<>= \t]+$/.test(range) ? range : 'unknown';
      const line = `pack ${i + 1}: ${status}${why ? ` (${why})` : ''}, installed ${safeVersion(version)}, selected ${selected ? safeVersion(selected) : 'none'}, source ${source}, host.core ${tested}`;
      log(`  ${id} (${line})`);
      return line;
    });
    const row = evidence(check, result, [summary, ...lines].join('\n'));
    return details.some(d => d.status === notChecked || d.unchecked) ? { ...row, unchecked: true } : row;
  } catch (error) {
    // The log stays on this PC, so it may say which folder it was. The PR body does not.
    log(`  Pack compatibility check failed (${error.code ?? error.name}${error.path ? ` at ${error.path}` : ''})`);
    // It broke off, so --finish has to ask as well (unchecked).
    return { ...evidence(check, 'failed', `${candidate}: blocked (could not inspect pack inputs)`), unchecked: true };
  }
}
