// Release evidence is a snapshot of the updater's local inputs. Never fetch, install or re-pin.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { coreVersion } from '../../../packages/core-lib/src/version.mjs';
import { parseVersion } from './changelog.mjs';
import { configFileOf } from './legacy-names.mjs';
import { yamlLib } from './migrations.mjs';
import { evidence } from './release-flow.mjs';
import { packRepos, releaseTagState } from './releases.mjs';
import { checkTargetPackRanges, selectPackReleases, upgradeRevisions } from './upgrade-launch.mjs';
import { readState, versionInfo } from './versions.mjs';

const runtime = fileURLToPath(new URL('../../../', import.meta.url));
const missing = 'missing compatible release';
const blocked = 'blocked';
const safeVersion = v => typeof v === 'string' && parseVersion(v) ? v : '?';

// The installed lock still names the old bytes while inspecting a moving pack.
// The updater verifies the replacement pin during prepare. Never issue one here.
function gateProblem(reasons, repinning) {
  return reasons.find(code => code !== 'core-out-of-range' &&
    !(repinning && ['lock-version-mismatch', 'artifact-mismatch', 'artifact-unverified'].includes(code)));
}

/** ref is the checked stage HEAD on a dry run, the release commit otherwise. */
export async function releasePackEvidence({ ws, prodCore, target, ref, log = () => {} }) {
  const check = 'pack compatibility';
  const candidate = `core v${target} at ${ref}`;
  const absent = why => evidence(check, 'skipped', `${candidate}: absent (${why})`);
  if (!prodCore || !fs.existsSync(path.join(prodCore, '.git'))) return absent('prod plan skipped');
  if (!ws || !fs.existsSync(configFileOf(ws))) return absent('no workspace configuration');

  try {
    const yaml = yamlLib(runtime);
    const roots = yaml.parse(fs.readFileSync(configFileOf(ws), 'utf8'))?.moduleRoots ?? [];
    if (!Array.isArray(roots) || roots.some(r => typeof r !== 'string' || !r || !fs.existsSync(path.resolve(ws, r)))) {
      return absent('invalid or missing module root');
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
    const plan = upgradeRevisions({ name: 'core', dir: prodCore, current: coreVersion(prodCore) }, repos, versions);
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
      const source = row.adopted ? 'adopted pin' : row.target ? `local tag v${row.target}` : 'installed';
      const selected = rejected && !row.adopted ? null : row.target ?? row.current;
      const conflict = pin && pin !== row.current ? 'lock-version-mismatch' : gateProblem(reasons, pin && row.target && versions);
      const why = conflict ?? failure?.code ?? ranges.problems.find(p => p.pack === row.id)?.code;
      let status = 'ready';
      if (rejected && !row.adopted && !conflict && reasons.includes('core-out-of-range')) status = missing;
      else if (why) status = blocked;
      else if (!row.range || !folder || !parseVersion(selected)) status = 'unverified';
      details.push({ id: row.id, status, version: row.current, selected, source, range: row.range, why });
    }

    if (!details.length) return absent('no enabled packs');
    const status = [blocked, missing, 'unverified', 'ready'].find(s => details.some(d => d.status === s));
    const result = status === 'ready' ? 'ok' : status === 'unverified' ? 'info' : 'failed';
    const summary = `${candidate}: ${status} (local tags only)`;
    // Never quote private pack names, paths, remotes or raw diagnostics in the PR.
    const lines = details.map(({ id, status, version, selected, source, range, why }, i) => {
      const tested = typeof range === 'string' && /^[0-9.v<>= \t]+$/.test(range) ? range : 'unknown';
      const line = `pack ${i + 1}: ${status}${why ? ` (${why})` : ''}, installed ${safeVersion(version)}, selected ${selected ? safeVersion(selected) : 'none'}, source ${source}, host.core ${tested}`;
      log(`  ${id} (${line})`);
      return line;
    });
    return evidence(check, result, [summary, ...lines].join('\n'));
  } catch (error) {
    log(`  Pack compatibility check failed (${error.code ?? error.name})`);
    return evidence(check, 'failed', `${candidate}: blocked (could not inspect pack inputs)`);
  }
}
