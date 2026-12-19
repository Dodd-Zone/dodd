import catalog from '../../../packages/core-lib/src/pack-catalog.json' with { type: 'json' };
import { TRUSTED_SOURCES } from '../../../packages/core-lib/src/pack-host.mjs';
import { compareVersions, satisfiesRange } from '../../../packages/core-lib/src/version.mjs';
import { CORE_REPO } from './release-artifact.mjs';
import { assetNames, SUMS_ASSET } from './release-fetch.mjs';
import { bump, manifest, requireThat, versionPattern } from './pack-bump.mjs';
import { list, oid, Pending, read, ref, tree } from './pack-github.mjs';

const owner = TRUSTED_SOURCES['dodd-zone'].owner;
const schema = 'dodd.pack-batch/1';
const stable = r => !r.draft && !r.prerelease && r.published_at && r.tag_name.startsWith('v') &&
  versionPattern.test(r.tag_name.slice(1));

async function ancestor(api, commit, tip) {
  if (tip === commit) return;
  const cmp = await api(`compare/${commit}...${tip}?per_page=1`);
  requireThat(cmp?.status === 'ahead' && cmp.merge_base_commit.sha === commit, 'not on expected branch: ' + commit);
}

function assets(row, release) {
  const { tarball, manifest } = assetNames({ name: row.repo.split('/')[1], version: row.version });
  row.assets = {};
  for (const name of [tarball, manifest, SUMS_ASSET]) {
    const found = release.assets.filter(a => a.name === name);
    if (found.length !== 1 || found[0].state !== 'uploaded' || !/^sha256:[a-f0-9]{64}$/.test(found[0].digest)) {
      throw new Pending('missing or incomplete asset ' + name);
    }
    row.assets[name] = found[0].digest;
  }
}

async function compatible(api, row, target, main, releases) {
  for (const release of releases.filter(stable).sort((a, b) => compareVersions(b.tag_name, a.tag_name))) {
    const tag = release.tag_name;
    const commit = await ref(api, 'tags/' + tag);
    await ancestor(api, commit, main);
    const m = manifest(await read(api, commit, 'dodd.pack.yaml'), row.id);
    requireThat('v' + m.version === tag, 'tag and manifest differ: ' + tag);
    if (!satisfiesRange(target, m.host.core)) continue;
    requireThat(await ref(api, 'tags/' + tag) === commit, 'published tag moved');
    Object.assign(row, { state: 'compatible', tag, version: m.version, range: m.host.core, commit, release: release.id });
    return release;
  }
  // Manual releases can have only a Git tag. Never duplicate the bump or
  // count that as evidence that the producer published verified assets.
  const tags = (await list(api, 'tags')).map(t => t.name)
    .filter(t => t.startsWith('v') && versionPattern.test(t.slice(1)) && !releases.some(r => r.tag_name === t))
    .sort((a, b) => compareVersions(b, a));
  for (const tag of tags) {
    const commit = await ref(api, 'tags/' + tag);
    await ancestor(api, commit, main);
    const m = manifest(await read(api, commit, 'dodd.pack.yaml'), row.id);
    requireThat('v' + m.version === tag, 'tag and manifest differ: ' + tag);
    if (!satisfiesRange(target, m.host.core)) continue;
    Object.assign(row, { tag, version: m.version, range: m.host.core, commit });
    throw new Pending('compatible tag ' + tag + ' needs a published release with verified assets');
  }
}
async function plan(api, row, context) {
  const { target, candidate, date } = context;
  const stage = await ref(api, 'heads/stage');
  const main = await ref(api, 'heads/main');
  const releases = await list(api, 'releases');
  const found = await compatible(api, row, target, main, releases);
  if (found) {
    assets(row, found);
    return;
  }
  if (!target.endsWith('.0')) throw new Pending('patch has no compatible release, manual inspection required');
  // Manual release commits may exist only on main. Build on the descendant
  // so the PR brings those commits back to stage without rewriting either ref.
  let source = stage;
  if (main !== stage) {
    const cmp = await api(`compare/${main}...${stage}?per_page=1`);
    if (cmp?.status === 'behind' && cmp.merge_base_commit.sha === stage) source = main;
    else requireThat(cmp?.status === 'ahead' && cmp.merge_base_commit.sha === main, 'main and stage diverged, reconcile first');
  }
  const base = { ...await tree(api, source), commit: source };
  const spec = { id: row.id, target, date, candidate, paths: new Set(base.entries.keys()), read: p => read(api, source, p) };
  const { files, ...info } = await bump(spec);
  const tag = 'v' + info.version;
  const branch = `compat/core-${target}-${stage}`;
  const title = 'Support core ' + target;
  Object.assign(row, { ...info, stage, main, tag, branch, title, paths: Object.keys(files), state: 'needed' });
  requireThat(!releases.filter(stable).some(r => compareVersions(r.tag_name, tag) > 0), 'newer release exists');
  requireThat(!releases.some(r => r.tag_name === tag) && !await ref(api, 'tags/' + tag, true), 'version collision ' + tag);
}

export async function batch({ target, candidate, mode = 'preview', api }) {
  requireThat(versionPattern.test(target) && mode === 'preview', 'invalid target or mode');
  oid(candidate);
  const core = (path) => api(CORE_REPO, path);
  const guard = async () => requireThat(await ref(core, 'heads/stage') === candidate, 'core candidate moved');
  await guard();
  const date = (await core('git/commits/' + candidate)).committer.date.slice(0, 10);
  requireThat(JSON.parse(await read(core, candidate, 'package.json')).version === target, 'wrong candidate version');
  const official = data => Object.entries(data.packs).filter(([, p]) => p.source === 'dodd-zone');
  const entries = official(catalog);
  const proposed = official(JSON.parse(await read(core, candidate, 'packages/core-lib/src/pack-catalog.json')));
  requireThat(proposed.length === entries.length && entries.every(([id, p]) =>
    proposed.some(([key, value]) => id === key && p.repo === value.repo)), 'candidate catalog differs from checkout');
  requireThat(entries.length && entries.every(([id, p]) => p.repo === 'dodd-pack-' + id), 'invalid official catalog');
  const context = { target, candidate, date };
  const packs = await Promise.all(entries.map(async ([id, p]) => {
    const repo = owner + '/' + p.repo;
    const row = { id, repo, candidate, runs: {} };
    try {
      await plan((...args) => api(repo, ...args), row, context);
    } catch (error) {
      row.state = error instanceof Pending ? 'pending' : 'failed';
      row.reason = error.message;
    }
    return row;
  }));
  let current = false;
  try {
    current = await ref(core, 'heads/stage') === candidate;
  } catch (error) {
    // Preserve the evidence from the completed checks if this final read fails.
    return { schema, mode, target, candidate, current, packs, ready: false, reason: error.message };
  }
  return { schema, mode, target, candidate, current, packs,
    ready: current && packs.every(p => p.state === 'compatible') };
}
