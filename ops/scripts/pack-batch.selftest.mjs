// Stateful, credential-free GitHub fixture. Run with node ops/scripts/pack-batch.selftest.mjs.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { run } from './pack-batch.mjs';
import { batch } from './lib/pack-batch.mjs';
import { github } from './lib/pack-github.mjs';
import { bump, caller, contract } from './lib/pack-bump.mjs';
import { CORE_REPO } from './lib/release-artifact.mjs';
import catalog from '../../packages/core-lib/src/pack-catalog.json' with { type: 'json' };

const hash = t => createHash('sha1').update(t).digest('hex');
const blob = t => hash(`blob ${Buffer.byteLength(t)}\0${t}`);
const candidate = hash('core'), base = hash('base'), old = hash('prior'), producer = hash('producer');
const versions = { 'agent-integration': '0.2.1', github: '0.3.2', widget: '0.4.3',
  'workspace-automation': '0.3.2', 'worktree-monitoring': '0.4.2' };
const active = `name: Pack release
on:
  workflow_dispatch:
  release:
    types: [published]
permissions: {}
jobs:
  test:
    permissions:
      contents: read
    uses: ./.github/workflows/ci.yml
    with:
      candidate: ${old}
  rehearse:
    if: github.event_name == 'workflow_dispatch'
    needs: test
    permissions:
      contents: read
    uses: Dodd-Zone/.github/.github/workflows/pack-build.yml@${producer}
    with:
      core-sha: ${old}
      dist: EXPR{{ needs.test.outputs.dist }}
  release:
    if: github.event_name == 'release' && !github.event.release.prerelease && !github.event.release.draft
    needs: test
    permissions:
      contents: write
      id-token: write
      attestations: write
    uses: Dodd-Zone/.github/.github/workflows/pack-release.yml@${producer}
    with:
      core-sha: ${old}
      dist: EXPR{{ needs.test.outputs.dist }}
`.replaceAll('EXPR', '$');
const gate = `const coreVersion = JSON.parse(fs.readFileSync(path.join(CORE, "package.json"), "utf8")).version;
for (const [version, supported] of [
    ["0.59.99", false],
    ["0.60.0", true],
    ["0.61.0", true],
    ["0.62.0", true],
    ["0.63.0", true],
    ["0.63.99", true],
    ["0.64.0", false],
]) {}
`;

// The packs' ci.yml: only a dispatch with core-ref can test a chosen core.
const ci = input => `on:
  pull_request:
  workflow_dispatch:
${input ? '    inputs:\n      core-ref:\n        required: false\n' : ''}jobs:
  checks:
    name: Checks (EXPR{{ matrix.os }}, Node EXPR{{ matrix.node }}, core EXPR{{ inputs.core-ref || matrix.core-ref }})
    strategy:
      matrix:
        os: [ubuntu-latest, windows-latest]
        node: [24, 26]
        core-ref: [v0.60.0, v0.61.0]
`.replaceAll('EXPR', '$');
const ciPath = '.github/workflows/ci.yml';

function pack(id, compatible) {
  const version = versions[id];
  const files = {
    'package.json': `{\n  "version": "${version}",\n  "private": true\n}\n`,
    'dodd.pack.yaml': `schema: dodd.pack/1
id: ${id}
version: ${version}
packApi: 1
${id === 'widget' ? 'platforms: [win32]\n' : ''}host:
  core: "${compatible ? '>=0.60.0 <0.65.0' : '>=0.60.0 <0.64.0'}"
`,
    'CHANGELOG.md': `# Changelog\n\n${id === 'workspace-automation' ? '' : '## Unreleased\n\n'}## ${version} (2026-12-16)\n`,
    [caller]: active,
    ...(id !== 'agent-integration' && { [contract]: gate }),
    ...(id === 'worktree-monitoring' && { 'changelog/unreleased/2026-12-16-fix.md': '---\ntype: Fixed\nsummary: "Keep this fix"\n---\n' }),
  };
  const tag = 'v' + version;
  return { id, files, trees: { [hash(JSON.stringify(files))]: files }, snapshots: { [base]: files },
    commits: {}, refs: { 'heads/main': base, 'heads/stage': base, ['tags/' + tag]: base },
    prs: [], runs: [], releases: [publication(id, tag, 1)] };
}

function publication(id, tag, number, body = '') {
  const stem = 'dodd-pack-' + id + '-' + tag.slice(1);
  return { tag_name: tag, id: number, body, draft: false, prerelease: false, published_at: '2026-12-17',
    assets: [stem + '.tar.gz', stem + '.dodd-release.json', 'SHA256SUMS'].map(name =>
      ({ name, state: 'uploaded', digest: 'sha256:' + 'c'.repeat(64) })) };
}

function fixture(compatible = []) {
  const packs = Object.fromEntries(Object.keys(versions).map(id => [id, pack(id, compatible.includes(id))]));
  const writes = [];
  const f = { packs, writes, target: '0.64.0', candidate };
  let serial = 0;
  function start(p, file, event, branch, head, pr, coreRef) {
    p.runs.unshift({ id: ++serial, head_branch: branch, head_sha: head, event, file, conclusion: 'success',
      status: 'completed', run_attempt: 1, candidate: f.candidate, coreRef, pull_requests: pr ? [{ number: pr.number }] : [] });
  }
  const file = content => ({ type: 'file', encoding: 'base64', content: Buffer.from(content).toString('base64') });
  async function api(repo, url, method = 'GET', data) {
    const [path, search] = url.split('?');
    const query = new URLSearchParams(search);
    if (method !== 'GET') writes.push([repo, path, method, data]);
    if (repo === CORE_REPO) {
      assert.equal(method, 'GET');
      if (path === 'git/ref/heads/stage') return { object: { type: 'commit', sha: f.candidate } };
      if (path === 'git/commits/' + f.candidate) return { committer: { date: '2026-12-17T00:00:00Z' } };
      assert.equal(query.get('ref'), f.candidate);
      if (path.endsWith('/pack-catalog.json')) return file(JSON.stringify(f.catalog || catalog));
      return file(JSON.stringify({ version: f.target }));
    }
    const p = packs[repo.split('dodd-pack-')[1]];
    assert.equal(repo, 'Dodd-Zone/' + catalog.packs[p.id].repo);
    const { refs, snapshots, prs, runs, releases, commits, trees } = p;
    const ptr = name => ({ ref: name, sha: refs['heads/' + name], repo: { full_name: repo } });
    if (path.startsWith('git/ref/')) {
      const value = refs[path.slice(8)];
      return value ? { object: { type: 'commit', sha: value } } : null;
    }
    if (path === 'tags') return Object.keys(refs).filter(k => k.startsWith('tags/')).map(k => ({ name: k.slice(5) }));
    if (path.startsWith('contents/')) return file(snapshots[query.get('ref')][path.slice(9)]);
    if (path === 'compare/' + base + '...' + old) return { status: p.diverged ? 'diverged' : 'behind', merge_base_commit: { sha: old } };
    if (path.startsWith('compare/')) return { status: 'ahead', merge_base_commit: { sha: path.slice(8, 48) } };
    if (path.startsWith('git/trees/')) {
      const files = snapshots[path.slice(10)];
      return { sha: hash(JSON.stringify(files)), tree: Object.entries(files).map(([path, text]) =>
        ({ path, type: 'blob', mode: '100644', sha: blob(text) })) };
    }
    if (path === 'git/trees') {
      const files = { ...trees[data.base_tree] };
      for (const change of data.tree) {
        if (change.sha === null) delete files[change.path];
        else files[change.path] = change.content;
      }
      const sha = hash(JSON.stringify(files));
      trees[sha] = files;
      return { sha };
    }
    if (path === 'git/commits') {
      const sha = hash(JSON.stringify(data));
      commits[sha] = data;
      snapshots[sha] = trees[data.tree];
      return { sha };
    }
    if (path.startsWith('git/commits/')) return commits[path.slice(12)];
    if (path === 'git/refs' || path.startsWith('git/refs/')) {
      const name = path === 'git/refs' ? data.ref.slice(5) : path.slice(9);
      if (method === 'POST') assert(!refs[name]);
      else assert.equal(data.force, false);
      refs[name] = data.sha;
      for (const pr of prs.filter(pr => !pr.merged && 'heads/' + pr.head.ref === name)) {
        pr.head.sha = data.sha;
        start(p, 'ci.yml', 'pull_request', pr.head.ref, data.sha, pr);
      }
      return {};
    }
    if (path === 'pulls') {
      if (!data) return prs.filter(pr => pr.base.ref === query.get('base') && (!query.get('head') || pr.head.ref === query.get('head').split(':')[1]) &&
        (query.get('state') !== 'open' || pr.state === 'open'));
      const pr = { ...data, number: prs.length + 1, state: 'open', head: ptr(data.head), base: ptr(data.base) };
      prs.push(pr);
      start(p, 'ci.yml', 'pull_request', data.head, pr.head.sha, pr);
      return pr;
    }
    if (path.startsWith('pulls/')) {
      const pr = prs[Number(path.split('/')[1]) - 1];
      if (method === 'PATCH') Object.assign(pr, data);
      if (method !== 'PUT') return pr;
      throw Error('unexpected merge');
    }
    if (path.endsWith('/dispatches')) {
      start(p, path.split('/')[2], 'workflow_dispatch', data.ref, refs['heads/' + data.ref], null, data.inputs?.['core-ref']);
      return null;
    }
    if (path.endsWith('/runs')) {
      const filtered = runs.filter(r => r.file === path.split('/')[2] && r.event === query.get('event') &&
        r.head_sha === query.get('head_sha'));
      return { total_count: filtered.length, workflow_runs: filtered };
    }
    if (path.endsWith('/jobs')) {
      const run = runs.find(r => r.id === Number(path.split('/')[2]));
      const jobs = [];
      if (run.file === 'ci.yml') {
        for (const os of ['ubuntu-latest', 'windows-latest'].filter(os => os !== p.rehearsal?.drop)) for (const node of [24, 26]) {
          for (const core of run.coreRef ? [run.coreRef] : ['v0.60.0', 'v0.61.0']) {
            jobs.push({ name: `Checks (${os}, Node ${node}, core ${core})`, conclusion: p.rehearsal?.skip === os ? 'skipped' : 'success' });
          }
        }
        return { jobs, total_count: jobs.length };
      }
      for (const os of ['ubuntu-latest', 'windows-latest']) for (const node of [24, 26]) {
        for (const core of ['v0.60.0', 'v0.61.0', run.candidate]) {
          jobs.push({ name: `test / Checks (${os}, Node ${node}, core ${core})`, conclusion: 'success' });
        }
      }
      jobs.push({ name: run.event === 'release' ? 'release / publish' : 'rehearse / build', conclusion: 'success' });
      return { jobs, total_count: jobs.length };
    }
    if (path.endsWith('/check-runs')) return { total_count: 1, check_runs: [{ status: 'completed', conclusion: p.failure || 'success' }] };
    if (path.endsWith('/status')) return { total_count: 0 };
    if (path === 'releases') return releases;
    throw Error(method + ' ' + path);
  }
  f.request = async (address, options) => {
    assert.equal(options.redirect, 'error');
    const [, repo, path] = /^https:\/\/api\.github\.com\/repos\/(Dodd-Zone\/[\w-]+)\/(.+)$/.exec(address);
    const result = await api(repo, path, options.method, options.body && JSON.parse(options.body));
    if (path.endsWith('/dispatches')) return new Response(null, { status: 204 });
    return Response.json(result, { status: result === null ? 404 : 200 });
  };
  f.run = (mode = 'preview') => batch({ mode, api: async (...args) => {
    const response = await api(...args);
    return structuredClone(response);
  }, target: f.target, candidate: f.candidate });
  return f;
}

const gh = report => report.packs.find(p => p.id === 'github');
const good = (report, state) => assert.deepEqual(report.packs.map(p => p.reason || p.state),
  Object.keys(versions).map(() => state));
await assert.rejects(github(null, false, assert.fail)('test', 'test', 'POST'), /read-only/);
{
  const f = fixture();
  good(await f.run(), 'needed');
  assert.equal(f.writes.length, 0);
  f.target = '0.64.1';
  good(await f.run('prepare'), 'patch has no compatible release, manual inspection required');
  assert.equal(f.writes.length, 0);
  f.candidate = 'stage';
  await assert.rejects(f.run(), /full commit SHA/);
  f.candidate = candidate;
  f.catalog = { packs: {} };
  await assert.rejects(f.run('prepare'), /catalog differs/);
  assert.equal(f.writes.length, 0);
}
{
  const f = fixture();
  const report = await f.run('prepare');
  good(report, 'verified');
  const p = f.packs.github;
  const head = gh(report).head;
  const files = p.snapshots[head];
  assert.equal(JSON.parse(files['package.json']).version, '0.3.3');
  assert(files['dodd.pack.yaml'].includes('>=0.60.0 <0.65.0'));
  assert(files[contract].includes('["0.64.0", true]'));
  assert(files[contract].includes('["0.61.0", true]'));
  assert(files[contract].includes('["0.63.99", true]'));
  assert(files[contract].includes('["0.59.99", false]'));
  assert(!files[contract].includes('actualCore'));
  assert(files[contract].includes('["0.65.0", false]'));
  assert.equal(files[caller].split(candidate).length, 4);
  assert(files[caller].includes(producer));
  for (const row of report.packs) {
    const changes = f.packs[row.id].snapshots[row.head];
    if (row.id === 'widget') assert(changes['dodd.pack.yaml'].includes('platforms: [win32]'));
    if (row.id === 'worktree-monitoring') assert(changes['CHANGELOG.md'].includes('Keep this fix'));
  }
  const count = f.writes.length;
  good(await f.run('prepare'), 'verified');
  assert.equal(f.writes.length, count);
  f.candidate = hash('changed');
  good(await f.run('prepare'), 'verified');
  assert.equal(p.prs.length, 1);
}

const others = Object.keys(versions).filter(id => id !== 'github');
{
  const f = fixture(others);
  const p = f.packs.github;
  p.releases.length = 0;
  p.refs['heads/stage'] = old;
  f.target = '0.63.0';
  const manual = gh(await f.run('prepare'));
  assert.equal(manual.state, 'pending', manual.reason);
  assert.equal(manual.tag, 'v' + versions.github);
  assert.match(manual.reason, /compatible tag/);
  assert.equal(f.writes.length, 0);
  f.target = '0.64.0';
  p.diverged = true;
  assert.match(gh(await f.run('prepare')).reason, /diverged/);
  assert.equal(f.writes.length, 0);
  p.diverged = false;
  const report = await f.run('prepare');
  const row = gh(report);
  assert.equal(row.state, 'verified', row.reason);
  assert.deepEqual(p.commits[row.head].parents, [base]);
  assert.equal(p.prs[0].base.ref, 'stage');
  assert.equal(p.refs['heads/stage'], old);
}
{
  // A tag-only pack has no release caller and needs no producer, but only a ci.yml dispatch on the
  // target core can verify it.
  const tagOnly = (input, rehearsal) => {
    const f = fixture(others);
    delete f.packs.github.files[caller];
    f.packs.github.files[ciPath] = ci(input);
    f.packs.github.trees[hash(JSON.stringify(f.packs.github.files))] = f.packs.github.files;
    f.packs.github.rehearsal = rehearsal;
    return f;
  };
  let f = tagOnly(true);
  let row = gh(await f.run('prepare'));
  assert.equal(row.state, 'verified', row.reason);
  assert(!f.packs.github.snapshots[row.head][caller]);
  assert(!Object.keys(row.runs).some(label => label.startsWith('pack-release.yml')));
  assert(Object.keys(row.runs).some(label => label.startsWith('ci.yml workflow_dispatch')));
  assert(!f.packs.github.prs[0].body.includes('Producer'));
  assert.deepEqual(f.writes.filter(w => w[1].endsWith('/dispatches')).map(w => w[3].inputs), [{ 'core-ref': 'v0.64.0' }]);
  f = tagOnly(true, { skip: 'windows-latest' });
  assert.match(gh(await f.run('prepare')).reason, /unsuccessful or skipped/);
  f = tagOnly(true, { drop: 'windows-latest' });
  assert.match(gh(await f.run('prepare')).reason, /missing successful Checks \(windows-latest/);
  f = tagOnly(false);
  row = gh(await f.run('prepare'));
  assert.equal(row.state, 'prepared');
  assert.match(row.reason, /not verified/);
  assert(!f.writes.some(w => w[1].endsWith('/dispatches')));
}
{
  const f = fixture(others);
  f.packs.github.files['dodd.pack.yaml'] = f.packs.github.files['dodd.pack.yaml'].replace('<0.64.0', '<0.62.0');
  assert.match(gh(await f.run('prepare')).reason, /non-adjacent/);
  assert.equal(f.writes.length, 0);
}
console.log('ok: tag-only compatibility, divergent branches, stage behind a manual release');
{
  const f = fixture(others);
  const report = await f.run('prepare');
  const p = f.packs.github;
  p.snapshots[gh(report).head].unrelated = 'do not discard';
  const count = f.writes.length;
  assert.match(gh(await f.run('prepare')).reason, /unexpected compatibility branch/);
  assert.equal(f.writes.length, count);
}
{
  // The stage PR merged but nothing compatible is released: a rerun must not bump again,
  // whatever tags or Releases exist.
  for (const setup of [
    (p, head) => { p.refs['tags/v0.3.3'] = head; p.releases.push({ ...publication('github', 'v0.3.3', 2), prerelease: true }); },
    (p) => { for (const key of Object.keys(p.refs)) if (key.startsWith('tags/')) delete p.refs[key]; p.releases.length = 0; },
    () => {},
  ]) {
    const f = fixture(others);
    const p = f.packs.github;
    const merged = gh(await f.run('prepare')).head;
    p.refs['heads/stage'] = merged;
    Object.assign(p.prs[0], { state: 'closed', merged: true });
    setup(p, merged);
    const count = f.writes.length;
    for (const mode of ['preview', 'prepare']) {
      const row = gh(await f.run(mode));
      assert.equal(row.state, 'pending', `${mode} bumped to ${row.version}`);
      assert.match(row.reason, /stage already supports 0\.64\.0, release pending/);
    }
    assert.equal(f.writes.length, count);
    assert.equal(p.prs.length, 1);
  }
}
{
  // An unrelated stage commit while the stage PR is open must not open a second PR.
  const f = fixture(others);
  const p = f.packs.github;
  gh(await f.run('prepare'));
  const moved = hash('moved');
  p.snapshots[moved] = p.snapshots[base];
  p.refs['heads/stage'] = moved;
  const count = f.writes.length;
  for (const mode of ['preview', 'prepare']) assert.match(gh(await f.run(mode)).reason, /older stage, close it first/);
  assert.equal(f.writes.length, count);
  assert.equal(p.prs.length, 1);
}
{
  const repo = 'Dodd-Zone/dodd-pack-github', work = 'compat/core-0.64.0-' + base;
  const allowed = [['git/trees', 'POST', { base_tree: base, tree: [] }], ['pulls', 'POST', { title: 'x' }],
    ['git/refs', 'POST', { ref: 'refs/heads/' + work, sha: base }], ['git/refs/heads/' + work, 'PATCH', { sha: base, force: false }],
    ['pulls/1', 'PATCH', { body: 'x' }], ['actions/workflows/pack-release.yml/dispatches', 'POST', { ref: work }],
    ['actions/workflows/ci.yml/dispatches', 'POST', { ref: work, inputs: { 'core-ref': 'v0.64.0' } }]];
  const refused = [['pulls/1/merge', 'PUT'], ['git/refs/heads/main', 'PATCH', { sha: base, force: false }], ['git/refs/heads/' + work, 'DELETE'],
    ['git/refs/heads/' + work, 'PATCH', { sha: base, force: true }], ['git/refs', 'POST', { ref: 'refs/tags/v1.0.0', sha: base }],
    ['git/refs', 'POST', { ref: 'refs/heads/' + work + 'x', sha: base }], ['releases', 'POST', {}],
    ['pulls/1', 'PATCH', { body: 'x', base: 'main' }], ['pulls/1', 'PATCH', { state: 'closed' }],
    ['actions/workflows/ci.yml/dispatches', 'POST', { ref: work }],
    ['actions/workflows/ci.yml/dispatches', 'POST', { ref: work, inputs: { 'core-ref': 'main' } }],
    ['actions/workflows/ci.yml/dispatches', 'POST', { ref: 'main', inputs: { 'core-ref': 'v0.64.0' } }],
    ['actions/workflows/pack-release.yml/dispatches', 'POST', { ref: 'main' }]];
  const api = github('token', true, async () => new Response(null, { status: 204 }));
  for (const [path, method, body] of allowed) assert.equal(await api(repo, path, method, body), null, path);
  for (const [path, method, body] of refused) await assert.rejects(api(repo, path, method, body), /not allowed/, path);
  for (const other of [CORE_REPO, 'Dodd-Zone/.github', 'Dodd-Zone/dodd-pack-github/x']) {
    await assert.rejects(api(other, 'pulls', 'POST', {}), /not allowed/, other);
  }
}
{
  // The host range may only advance by one minor: a range that already covers the target is refused.
  const input = compatible => { const { files } = pack('github', compatible); return { id: 'github', target: '0.64.0', candidate,
    date: '2026-12-17', paths: new Set(Object.keys(files)), read: async p => files[p] }; };
  await assert.rejects(bump(input(true)), /non-adjacent/);
  assert.equal((await bump(input(false))).range, '>=0.60.0 <0.65.0');
}
{
  const f = fixture(others);
  const args = ['0.64', candidate, '--minutes', '0'];
  assert.equal(gh(await run(args, undefined, f.request)).state, 'needed');
  assert.equal(f.writes.length, 0);
  await assert.rejects(run([...args, '--prepare'], undefined, f.request), /GH_TOKEN/);
  const review = await run([...args, '--prepare'], 'fixture', f.request);
  assert.equal(gh(review).state, 'verified', gh(review).reason);
}
console.log('ok: prepare, refresh, matrix verification and read-only preview');
