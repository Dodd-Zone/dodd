import catalog from '../../../packages/core-lib/src/pack-catalog.json' with { type: 'json' };
import { TRUSTED_SOURCES } from '../../../packages/core-lib/src/pack-host.mjs';
import { compareVersions, satisfiesRange } from '../../../packages/core-lib/src/version.mjs';
import { CORE_REPO } from './release-artifact.mjs';
import { assetNames, SUMS_ASSET } from './release-fetch.mjs';
import { bump, caller, manifest, requireThat, versionPattern } from './pack-bump.mjs';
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
    // A rerun from scratch must not turn a failed batch publication into success.
    const source = /\n\nCore ([0-9a-f]{40}), reviewed pack [0-9a-f]{40}, PR #\d+$/.exec(release.body);
    if (source) {
      const workflowText = await read(api, commit, caller);
      requireThat(workflowText.includes('candidate: ' + source[1]), 'published candidate mismatch');
      await workflow(api, { file: pilot, event: 'release', branch: tag, head: commit, candidate: source[1],
        evidence: row.runs, wait: async () => false });
    }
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
  const body = `${row.summary}\n\nCore candidate ${row.candidate}\nPack head ${head}\nProducer ${row.producer}`;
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

async function plan(api, row, context, reviewed) {
  const { target, candidate, date, mode, guard } = context;
  const stage = reviewed?.pr ? oid(reviewed.stage) : await ref(api, 'heads/stage');
  const main = reviewed?.pr ? oid(reviewed.main) : await ref(api, 'heads/main');
  const releases = await list(api, 'releases');
  if (!reviewed?.pr) {
    const found = await compatible(api, row, target, main, releases);
    if (found) {
      if (reviewed) requireThat(found.id === reviewed.release && row.commit === reviewed.commit, 'compatible release changed');
      assets(row, found);
      return;
    }
    requireThat(!reviewed, 'no reviewed compatibility PR');
    if (!target.endsWith('.0')) throw new Pending('patch has no compatible release, manual inspection required');
  }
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
  if (reviewed) {
    requireThat(reviewed.state === 'verified' && reviewed.tag === tag && reviewed.producer === info.producer &&
      reviewed.pr && reviewed.candidate === candidate, 'reviewed batch mismatch');
    row.head = oid(reviewed.head);
    row.pr = reviewed.pr;
  } else {
    requireThat(!releases.some(r => r.tag_name === tag) && !await ref(api, 'tags/' + tag, true), 'version collision ' + tag);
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
  }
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
  const pr = await pull(api, row, 'stage', branch, row.head, row.pr, mode === 'prepare');
  if (!pr) return;
  row.pr = pr.number;
  row.url = `https://github.com/${row.repo}/pull/${pr.number}`;
  if (reviewed) {
    if (!pr.merged) {
      // A separate compatible release may have shipped during review. Never
      // race it or accept a same-version collision as a successful retry.
      requireThat(!releases.some(r => r.tag_name === tag) && !await ref(api, 'tags/' + tag, true), 'version collision ' + tag);
      const found = await compatible(api, row, target, main, releases);
      if (found) {
        assets(row, found);
        return;
      }
    }
    return publish(api, row, context, pr);
  }
  requireThat(!pr.merged && pr.base.sha === stage, 'stage changed');
  await verify(api, row, context, branch, row.head, pr.number);
  await guard();
  requireThat(await ref(api, 'heads/' + branch) === row.head && await ref(api, 'heads/stage') === stage &&
    await ref(api, 'heads/main') === main, 'pack refs moved');
  row.state = 'verified';
}

async function verify(api, row, context, branch, head, pr) {
  const common = { branch, head, evidence: row.runs, wait: context.wait };
  if (pr === row.pr || !pr) {
    await workflow(api, { ...common, file: pilot, event: 'workflow_dispatch', candidate: row.candidate,
      dispatch: context.mode === 'prepare' || !pr });
  }
  await workflow(api, { ...common, file: 'ci.yml', event: pr ? 'pull_request' : 'push', pr });
  await checks(api, head);
}

// GitHub's merge endpoint has a head lease only. Require the original pair of
// parents and identical reviewed tree afterwards, including when resuming.
async function merge(api, row, context, pr, base, expected, branch, head, precheck) {
  if (!pr.merged) {
    await verify(api, row, context, branch, head, pr.number);
    await context.guard();
    await precheck();
    const fresh = await pull(api, row, base, branch, head, pr.number, false);
    requireThat(fresh.base.sha === expected && await ref(api, 'heads/' + base) === expected &&
      await ref(api, 'heads/' + branch) === head, 'merge refs moved');
    const result = await api(`pulls/${pr.number}/merge`, 'PUT', { sha: head, merge_method: 'merge' });
    requireThat(result.merged, 'merge refused');
    pr = { merge_commit_sha: result.sha };
  }
  const commit = oid(pr.merge_commit_sha);
  const merged = await api('git/commits/' + commit);
  requireThat(merged.parents.map(p => p.sha).join() === [expected, head].join() &&
    merged.tree.sha === row.tree, 'unexpected merge parents or tree');
  return commit;
}

async function publish(api, row, context, pr) {
  const { tag, main, stage, branch, head } = row;
  const existing = () => api('releases/tags/' + tag);
  const tagRef = () => ref(api, 'tags/' + tag, true);
  const marker = `${row.summary}\n\nCore ${row.candidate}, reviewed pack ${head}, PR #${row.pr}`;
  const precheck = async () => {
    requireThat(await ref(api, 'heads/main') === main && !await tagRef() &&
      !(await list(api, 'releases')).some(r => r.tag_name === tag), 'main moved or version collision');
  };
  if (!pr.merged) await precheck();
  row.staged = await merge(api, row, context, pr, 'stage', stage, branch, head, precheck);
  const promotion = await pull(api, row, 'main', 'stage', row.staged, null, false);
  if (!promotion?.merged) {
    await precheck();
    requireThat(await ref(api, 'heads/stage') === row.staged, 'stage moved');
  }
  const releasePr = promotion || await pull(api, row, 'main', 'stage', row.staged, null, true);
  row.promotion = releasePr.number;
  row.commit = await merge(api, row, context, releasePr, 'main', main, 'stage', row.staged, precheck);
  const guard = async () => {
    await context.guard();
    requireThat(await ref(api, 'heads/main') === row.commit &&
      [row.staged, row.commit].includes(await ref(api, 'heads/stage')), 'release refs moved');
  };
  await guard();
  let release = await existing();
  if (!release) {
    await verify(api, row, context, 'main', row.commit);
    await guard();
    requireThat(!(await list(api, 'releases')).some(r => r.tag_name === tag), 'release collision');
    if (!await tagRef()) await api('git/refs', 'POST', { ref: 'refs/tags/' + tag, sha: row.commit });
    await guard();
    requireThat(await tagRef() === row.commit, 'tag collision');
    release = await api('releases', 'POST', { tag_name: tag, target_commitish: row.commit,
      name: tag, body: marker, draft: false, prerelease: false });
  }
  row.release = release.id;
  requireThat(stable(release) && release.tag_name === tag && release.body === marker &&
    await tagRef() === row.commit, 'foreign release or moved tag');
  await workflow(api, { file: pilot, event: 'release', branch: tag, head: row.commit, candidate: row.candidate,
    evidence: row.runs, wait: context.wait });
  const current = await existing();
  requireThat(current?.id === release.id && current.body === marker && stable(current) &&
    await tagRef() === row.commit, 'publication moved');
  assets(row, current);
  await guard();
  if (await ref(api, 'heads/stage') === row.staged) {
    await api('git/refs/heads/stage', 'PATCH', { sha: row.commit, force: false });
  }
  requireThat(await ref(api, 'heads/stage') === row.commit && await tagRef() === row.commit, 'final refs moved');
  row.state = 'published';
}

export async function batch({ target, candidate, mode = 'preview', review, api, wait = async () => false }) {
  requireThat(versionPattern.test(target) && ['preview', 'prepare', 'release'].includes(mode), 'invalid target or mode');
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
  if (mode === 'release') requireThat(review?.schema === schema && review.mode === 'prepare' && review.current &&
    review.candidate === candidate && review.target === target && review.packs.length === entries.length &&
    entries.every(([id], i) => review.packs[i].id === id), 'expected the reviewed prepare report');
  const context = { target, candidate, date, mode, guard, wait };
  const packs = await Promise.all(entries.map(async ([id, p], index) => {
    const repo = owner + '/' + p.repo;
    const row = { id, repo, candidate, runs: {} };
    try {
      const reviewed = mode === 'release' ? review.packs[index] : null;
      if (reviewed) requireThat(reviewed.repo === repo && ['verified', 'compatible'].includes(reviewed.state),
        'no eligible reviewed head');
      await plan((...args) => api(repo, ...args), row, context, reviewed);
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
    ready: current && packs.every(p => ['compatible', 'published'].includes(p.state)) };
}
