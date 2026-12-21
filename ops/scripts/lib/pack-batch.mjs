import catalog from '../../../packages/core-lib/src/pack-catalog.json' with { type: 'json' };
import { TRUSTED_SOURCES } from '../../../packages/core-lib/src/pack-host.mjs';
import { compareVersions, satisfiesRange } from '../../../packages/core-lib/src/version.mjs';
import { CORE_REPO } from './release-artifact.mjs';
import { isDeepStrictEqual } from 'node:util';
import { bump, dispatchMatrix, manifest, parseYaml, requireThat, versionPattern } from './pack-bump.mjs';
import { checks, list, matches, oid, Pending, read, ref, tree, workflow, writeBranch } from './pack-github.mjs';
import { publishTag, tagInfo } from './pack-publish.mjs';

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

// Released means an annotated v<version> tag on main whose manifest range covers the target. A
// Release object is not required and a lightweight tag never counts. Only the newest annotated
// tag counts: when it excludes the target the pack needs a bump, whatever an older tag said. A tag
// whose only Release is a draft or pre-release is not a release.
async function compatible(api, row, target, main, releases) {
  const names = (await list(api, 'tags')).map(t => t.name)
    .filter(t => t.startsWith('v') && versionPattern.test(t.slice(1)) && !releases.some(r => r.tag_name === t && !stable(r)))
    .sort((a, b) => compareVersions(b, a));
  let tag, commit;
  for (const name of names) {
    const found = await tagInfo(api, name);
    requireThat(found, 'tag disappeared: ' + name);
    if (!found.annotated) {
      (row.warnings ??= []).push(`lightweight tag ${name} is ignored: only an annotated tag counts as a release`);
      continue;
    }
    [tag, commit] = [name, found.commit];
    break;
  }
  if (!tag) return false;
  await ancestor(api, commit, main);
  const m = manifest(await read(api, commit, 'dodd.pack.yaml'), row.id);
  requireThat('v' + m.version === tag, 'tag and manifest differ: ' + tag);
  if (!satisfiesRange(target, m.host.core)) return false;
  Object.assign(row, { state: 'compatible', tag, version: m.version, range: m.host.core, commit });
  return true;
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

// Once a release has merged into main and stage has moved on, each holds commits the other lacks. That is
// safe only while everything main added is release bookkeeping and stage did not touch the same files.
// The compat commit then takes main's side and has both as parents, so the Release PR merges cleanly and
// the folded changelog is not reverted. Content on main that is not from a release is a real divergence.
// Changelog files are release bookkeeping. package.json and dodd.pack.yaml are only when nothing but the
// version field differs. The pilot caller and the contract table are refused: a release prep that touches
// them is not a plain release.
async function bookkeeping(api, path, was, main) {
  if (path === 'CHANGELOG.md' || path.startsWith('changelog/')) return true;
  if (!['package.json', 'dodd.pack.yaml'].includes(path)) return false;
  const [a, b] = await Promise.all([was, main].map(commit => read(api, commit, path).catch(() => null)));
  if (a === null || b === null) return false;
  const bare = ({ version, ...rest }) => rest;
  const parse = path === 'package.json' ? JSON.parse : parseYaml;
  return isDeepStrictEqual(bare(parse(a)), bare(parse(b)));
}
async function releaseMerge(api, mergeBase, stage, main) {
  const [was, here, there] = (await Promise.all([mergeBase, stage, main].map(c => tree(api, c)))).map(t => t.entries);
  const delta = {};
  for (const path of new Set([...was.keys(), ...there.keys()])) {
    if (there.get(path) === was.get(path)) continue;
    requireThat(await bookkeeping(api, path, mergeBase, main), 'main and stage diverged, reconcile first: main changed ' + path);
    if (here.get(path) === there.get(path)) continue;
    requireThat(here.get(path) === was.get(path), 'main and stage diverged, reconcile first: both changed ' + path);
    delta[path] = there.has(path) ? await read(api, main, path) : null;
  }
  return delta;
}

async function plan(api, row, context, reviewed) {
  const { target, candidate, date, mode, guard } = context;
  const stage = reviewed?.pr ? oid(reviewed.stage) : await ref(api, 'heads/stage');
  const main = reviewed?.pr ? oid(reviewed.main) : await ref(api, 'heads/main');
  const releases = await list(api, 'releases');
  if (!reviewed?.pr) {
    if (await compatible(api, row, target, main, releases)) {
      if (reviewed) requireThat(row.commit === reviewed.commit, 'compatible release changed');
      return;
    }
    requireThat(!reviewed, 'no reviewed compatibility PR');
    if (!target.endsWith('.0')) throw new Pending('patch has no compatible release, manual inspection required');
  }
  // Manual release commits may exist only on main. Build on the descendant
  // so the PR brings those commits back to stage without rewriting either ref.
  let source = stage, delta = {}, joined = false;
  if (main !== stage) {
    const cmp = await api(`compare/${main}...${stage}?per_page=1`);
    if (cmp?.status === 'behind' && cmp.merge_base_commit.sha === stage) source = main;
    else if (cmp?.status === 'diverged') {
      joined = true;
      delta = await releaseMerge(api, oid(cmp.merge_base_commit.sha), stage, main);
    } else requireThat(cmp?.status === 'ahead' && cmp.merge_base_commit.sha === main, 'main and stage diverged, reconcile first');
  }
  // Stage already supports the target but nothing compatible is released: never bump again,
  // whatever tags or Releases exist. This also covers manual version edits.
  if (satisfiesRange(target, manifest(await read(api, source, 'dodd.pack.yaml'), row.id).host.core)) {
    throw new Pending(`stage already supports ${target}, release pending`);
  }
  const base = { ...await tree(api, source), commit: source };
  const paths = new Set([...base.entries.keys(), ...Object.keys(delta)].filter(p => delta[p] !== null));
  const spec = { id: row.id, target, date, candidate, paths, read: p => Object.hasOwn(delta, p)
    ? (requireThat(delta[p] !== null, 'missing file ' + p), delta[p]) : read(api, source, p) };
  const build = async over => { const { files, ...info } = await bump({ ...spec, ...over }); return { files: { ...delta, ...files }, info }; };
  const { files, info } = await build();
  if (joined) row.fromMain = Object.keys(delta).sort();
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
        requireThat(marker && matches(base, prior, (await build({ candidate: marker[1], date: marker[2] })).files),
          'unexpected compatibility branch changes');
        head = null;
      }
    }
    if (!head) {
      if (mode === 'preview') return;
      await guard();
      head = await writeBranch(api, branch, base, previous, files, `Dodd compatibility ${candidate} ${date}`, stage, main, joined && main);
    }
    row.head = head;
  }
  const actual = await tree(api, row.head);
  requireThat(matches(base, actual, files), 'unreviewed pack tree');
  await ancestor(api, source, row.head);
  if (joined) await ancestor(api, main, row.head);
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
    if (pr.merged) return publish(api, row, context, pr);
    // A separate compatible release may have shipped during review. Never
    // race it or accept a same-version collision as a successful retry.
    requireThat(!releases.some(r => r.tag_name === tag) && !await ref(api, 'tags/' + tag, true), 'version collision ' + tag);
    if (await compatible(api, row, target, main, releases)) return;
    throw new Pending(`compatibility PR #${pr.number} awaits a maintainer merge`);
  }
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
    await workflow(api, { ...common, file: pilot, event: 'workflow_dispatch', candidate: row.candidate, dispatch: context.mode === 'prepare' });
  }
  await workflow(api, { ...common, file: 'ci.yml', event: pr ? 'pull_request' : 'push' });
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

// A maintainer merges every PR with a merge commit. Require the original pair of parents and the
// reviewed tree, since GitHub's merge API only guards the head. Never merges anything itself.
async function mergedInto(api, row, pr, parent, head) {
  const commit = oid(pr.merge_commit_sha);
  const merged = await api('git/commits/' + commit);
  requireThat(merged.parents.map(p => p.sha).join() === [parent, head].join() && merged.tree.sha === row.tree,
    'unexpected merge parents or tree');
  return commit;
}

// Resumable at every step, and it stops at each PR a maintainer must merge: compatibility PR into stage,
// then Release PR from stage into main. Only after both merged does it tag the Release PR's merge commit.
// Stage is left alone: it trails main by that merge until the next compatibility PR brings it back.
async function publish(api, row, context, pr) {
  const { tag, main, stage, head } = row;
  const message = `Dodd ${row.id} pack ${row.version}`;
  const precheck = async () => requireThat(await ref(api, 'heads/main') === main && !await ref(api, 'tags/' + tag, true) &&
    !(await list(api, 'releases')).some(r => r.tag_name === tag), 'main moved or version collision');
  // Read-only: the saved report is not proof. Re-read the rehearsal and CI for the reviewed head, including
  // the run on the target core, before anything is opened or tagged. Nothing is dispatched in release mode.
  requireThat(await verify(api, row, context, row.branch, head, row.pr), 'no run proves the target core on ' + head);
  row.staged = await mergedInto(api, row, pr, stage, head);
  let promotion = await pull(api, row, 'main', 'stage', row.staged, null, false);
  if (!promotion?.merged) {
    await precheck();
    requireThat(await ref(api, 'heads/stage') === row.staged, 'stage moved');
    promotion ||= await pull(api, row, 'main', 'stage', row.staged, null, true);
  }
  row.promotion = promotion.number;
  if (!promotion.merged) throw new Pending(`release PR #${promotion.number} awaits a maintainer merge`);
  row.commit = await mergedInto(api, row, promotion, main, row.staged);
  // Main may have moved on since the merge. Tag the merge commit, never main's tip, and only while it is on main.
  const tip = await ref(api, 'heads/main');
  await ancestor(api, row.commit, tip);
  // The merge tree is the reviewed tree (checked above). Main's push CI covers the released cores only.
  await workflow(api, { branch: 'main', head: row.commit, evidence: row.runs, wait: context.wait, file: 'ci.yml', event: 'push' });
  await checks(api, row.commit);
  await context.guard();
  await publishTag(api, { tag, commit: row.commit, message });
  row.state = 'published';
}

// `adopted` lists the owner's adopted packs ({ id, version, range }): they are not in the catalog, so only
// their tested core range can show that the target would break them.
// `preflight(repos)` runs in release mode before any pack is touched: it checks the credential for the tag step.
export async function batch({ target, candidate, mode = 'preview', review, adopted = [], api, wait = async () => false, preflight }) {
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
  if (mode === 'release') await preflight?.(entries.map(([, p]) => owner + '/' + p.repo));
  const pins = adopted.map(a => ({ ...a, compatible: satisfiesRange(target, a.range) }));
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
    return { schema, mode, target, candidate, current, packs, adopted: pins, ready: false, reason: error.message };
  }
  return { schema, mode, target, candidate, current, packs, adopted: pins,
    ready: current && pins.every(a => a.compatible) && packs.every(p => ['compatible', 'published'].includes(p.state)) };
}
