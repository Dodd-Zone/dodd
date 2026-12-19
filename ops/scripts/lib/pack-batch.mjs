import catalog from '../../../packages/core-lib/src/pack-catalog.json' with { type: 'json' };
import { TRUSTED_SOURCES } from '../../../packages/core-lib/src/pack-host.mjs';
import { compareVersions, satisfiesRange } from '../../../packages/core-lib/src/version.mjs';
import { CORE_REPO } from './release-artifact.mjs';
import { assetNames, SUMS_ASSET } from './release-fetch.mjs';
import { bump, dispatchMatrix, manifest, requireThat, versionPattern } from './pack-bump.mjs';
import { checks, list, matches, oid, Pending, read, ref, tree, workflow, writeBranch } from './pack-github.mjs';

const owner = TRUSTED_SOURCES['dodd-zone'].owner;
const pilot = 'pack-release.yml';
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
async function pull(api, row, base, branch, head, number, create) {
  const title = base === 'main' ? 'Release ' + row.version : row.title;
  const body = `${row.summary}\n\nCore candidate ${row.candidate}\nPack head ${head}${row.producer ? '\nProducer ' + row.producer : ''}`;
  if (!number) {
    const candidates = await list(api, `pulls?state=all&base=${base}&head=${owner}:${branch}`);
    const found = candidates.filter(p => p.state === 'open' || p.head.sha === head);
    requireThat(found.length <= 1, 'ambiguous PR');
    if (found.length) number = found[0].number;
    else if (create) number = (await api('pulls', 'POST', { base, head: branch, title, body })).number;
    else return null;
  }
  requireThat(Number.isSafeInteger(number) && number > 0, 'invalid PR');
  let pr = await api('pulls/' + number);
  requireThat(pr?.head.repo?.full_name === row.repo && pr.base.repo.full_name === row.repo &&
    pr.head.ref === branch && pr.head.sha === head && pr.base.ref === base && !pr.draft &&
    (pr.state === 'open' || pr.merged) && pr.title === title, 'PR closed, changed or moved');
  if (base === 'stage' && create && !pr.merged && pr.body !== body) {
    pr = await api('pulls/' + number, 'PATCH', { body });
  }
  requireThat(pr.body === body, 'unexpected PR body');
  return pr;
}
async function plan(api, row, context) {
  const { target, candidate, date, mode, guard } = context;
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
  // Stage already supports the target but nothing compatible is released: never bump again,
  // whatever tags or Releases exist. This also covers manual version edits.
  if (satisfiesRange(target, manifest(await read(api, source, 'dodd.pack.yaml'), row.id).host.core)) {
    throw new Pending(`stage already supports ${target}, release pending`);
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
  // A branch is named for its stage base. A moved stage must not leave a second PR for the same version.
  const open = (await list(api, 'pulls?state=open&base=stage')).find(p => p.head.repo?.full_name === row.repo &&
    p.head.ref.startsWith(`compat/core-${target}-`) && p.head.ref !== branch);
  if (open) throw new Pending(`open compatibility PR #${open.number} is for an older stage, close it first`);
  const previous = await ref(api, 'heads/' + branch, true);
  let head = previous;
  if (previous) {
    const prior = await tree(api, previous);
    if (!matches(base, prior, files)) {
      // A refresh may only replace our own previous generated tree on the same stage.
      const old = await api('git/commits/' + previous);
      const marker = /^Dodd compatibility ([0-9a-f]{40}) (\d{4}-\d\d-\d\d)$/.exec(old.message);
      requireThat(marker && matches(base, prior, (await bump({ ...spec, candidate: marker[1], date: marker[2] })).files),
        'unexpected compatibility branch changes');
      head = null;
    }
  }
  if (!head) {
    if (mode === 'preview') return;
    await guard();
    head = await writeBranch(api, branch, base, previous, files, `Dodd compatibility ${candidate} ${date}`, stage, main);
  }
  row.head = head;
  const actual = await tree(api, row.head);
  requireThat(matches(base, actual, files), 'unreviewed pack tree');
  await ancestor(api, source, row.head);
  row.tree = actual.tree;
  row.compare = `https://github.com/${row.repo}/compare/${main}...${row.head}`;
  if (mode === 'prepare') {
    await guard();
    requireThat(await ref(api, 'heads/stage') === stage && await ref(api, 'heads/' + branch) === row.head,
      'pack refs moved before opening PR');
  }
  const pr = await pull(api, row, 'stage', branch, row.head, null, mode === 'prepare');
  if (!pr) return;
  row.pr = pr.number;
  row.url = `https://github.com/${row.repo}/pull/${pr.number}`;
  requireThat(!pr.merged && pr.base.sha === stage, 'stage changed');
  const tested = await verify(api, row, context, branch, row.head, pr.number);
  await guard();
  requireThat(await ref(api, 'heads/' + branch) === row.head && await ref(api, 'heads/stage') === stage &&
    await ref(api, 'heads/main') === main, 'pack refs moved');
  row.state = tested ? 'verified' : 'prepared';
  if (!tested) row.reason = 'ci.yml cannot test the target core, so the pack is not verified';
}

async function verify(api, row, context, branch, head, pr) {
  const common = { branch, head, evidence: row.runs, wait: context.wait };
  if (row.producer) {
    await workflow(api, { ...common, file: pilot, event: 'workflow_dispatch', candidate: row.candidate,
      dispatch: context.mode === 'prepare' });
  }
  await workflow(api, { ...common, file: 'ci.yml', event: pr ? 'pull_request' : 'push', pr });
  // Only a producer pilot or a dispatched ci.yml run exercises the target core. A pack's own matrix may not.
  let tested = Boolean(row.producer);
  if (!tested) {
    const os = dispatchMatrix(await read(api, head, '.github/workflows/ci.yml'));
    if (os) {
      const core = 'v' + context.target;
      const run = await workflow(api, { ...common, file: 'ci.yml', event: 'workflow_dispatch', inputs: { 'core-ref': core },
        dispatch: context.mode === 'prepare' });
      const jobs = (await list(api, `actions/runs/${run.id}/attempts/${run.run_attempt}/jobs`, 'jobs'))
        .filter(j => /(^| \/ )Checks \(/.test(j.name));
      requireThat(jobs.every(j => j.conclusion === 'success'), 'unsuccessful or skipped ci.yml job on ' + core);
      for (const name of os) {
        requireThat(jobs.some(j => j.name.includes(`(${name}, `) && j.name.endsWith(', core ' + core + ')')),
          `missing successful Checks (${name}, core ${core})`);
      }
      tested = true;
    }
  }
  await checks(api, head);
  return tested;
}

export async function batch({ target, candidate, mode = 'preview', api, wait = async () => false }) {
  requireThat(versionPattern.test(target) && ['preview', 'prepare'].includes(mode), 'invalid target or mode');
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
  const context = { target, candidate, date, mode, guard, wait };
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
    // Preserve the evidence from completed writes if this final read fails.
    return { schema, mode, target, candidate, current, packs, ready: false, reason: error.message };
  }
  return { schema, mode, target, candidate, current, packs,
    ready: current && packs.every(p => p.state === 'compatible') };
}
