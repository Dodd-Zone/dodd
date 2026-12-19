// Stateful, credential-free GitHub fixture. Run with node ops/scripts/pack-batch.selftest.mjs.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { run } from './pack-batch.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { batch } from './lib/pack-batch.mjs';
import { github } from './lib/pack-github.mjs';
import { caller, contract } from './lib/pack-bump.mjs';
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
  function start(p, file, event, branch, head, pr) {
    p.runs.unshift({ id: ++serial, head_branch: branch, head_sha: head, event, file, conclusion: 'success',
      status: 'completed', run_attempt: 1, candidate: f.candidate, pull_requests: pr ? [{ number: pr.number }] : [] });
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
      if (!data) return prs.filter(pr => pr.base.ref === query.get('base') && pr.head.ref === query.get('head').split(':')[1]);
      const pr = { ...data, number: prs.length + 1, state: 'open', head: ptr(data.head), base: ptr(data.base) };
      prs.push(pr);
      start(p, 'ci.yml', 'pull_request', data.head, pr.head.sha, pr);
      return pr;
    }
    if (path.startsWith('pulls/')) {
      const pr = prs[Number(path.split('/')[1]) - 1];
      if (method === 'PATCH') Object.assign(pr, data);
      if (method !== 'PUT') return pr;
      assert.equal(data.sha, pr.head.sha);
      assert.equal(data.merge_method, 'merge');
      const sha = hash('merge' + data.sha);
      const name = pr.base.ref;
      snapshots[sha] = snapshots[data.sha];
      commits[sha] = { tree: { sha: hash(JSON.stringify(snapshots[sha])) }, parents: [ptr(name), pr.head] };
      Object.assign(pr, { merged: true, state: 'closed', merge_commit_sha: sha });
      refs['heads/' + name] = sha;
      if (name === 'main') start(p, 'ci.yml', 'push', name, sha);
      return { merged: true, sha };
    }
    if (path.endsWith('/dispatches')) {
      start(p, 'pack-release.yml', 'workflow_dispatch', data.ref, refs['heads/' + data.ref]);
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
    if (path.startsWith('releases/tags/')) return releases.find(r => r.tag_name === path.slice(14)) || null;
    if (path === 'releases') {
      if (!data) return releases;
      assert.equal(refs['tags/' + data.tag_name], data.target_commitish);
      const release = publication(p.id, data.tag_name, releases.length + 1, data.body);
      releases.push(release);
      start(p, 'pack-release.yml', 'release', data.tag_name, data.target_commitish);
      if (p.partial) release.assets.pop();
      return release;
    }
    throw Error(method + ' ' + path);
  }
  f.request = async (address, options) => {
    assert.equal(options.redirect, 'error');
    const [, repo, path] = /^https:\/\/api\.github\.com\/repos\/(Dodd-Zone\/[\w-]+)\/(.+)$/.exec(address);
    const result = await api(repo, path, options.method, options.body && JSON.parse(options.body));
    if (path.endsWith('/dispatches')) return new Response(null, { status: 204 });
    return Response.json(result, { status: result === null ? 404 : 200 });
  };
  f.run = (mode = 'preview', review) => batch({ mode, review, api: async (...args) => {
    const response = await api(...args);
    f.after?.(...args);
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
  const f = fixture(['widget']);
  const report = await f.run('prepare');
  assert.equal(report.packs.find(p => p.id === 'widget').state, 'compatible');
  assert(!f.writes.some(([repo]) => repo.endsWith('widget')));
  const result = await f.run('release', report);
  assert(result.ready, JSON.stringify(result.packs.map(p => p.reason)));
  assert.equal(result.packs.filter(p => p.state === 'published').length, 4);
  assert.equal(f.writes.filter(([, path]) => path === 'releases').length, 4);
  const count = f.writes.length;
  assert((await f.run('release', report)).ready);
  assert.equal(f.writes.length, count);
  f.target = '0.64.2';
  good(await f.run('prepare'), 'compatible');
  assert.equal(f.writes.length, count);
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
  await assert.rejects(f.run('release', report), /reviewed prepare report/);
}
console.log('ok: preview, patch, compatible skip, all five layouts, refresh, publish and retry');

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
  assert((await f.run('release', report)).ready);
  assert.equal(p.prs[1].head.ref, 'stage');
  assert.equal(p.prs[1].base.ref, 'main');
}
{
  const f = fixture(others);
  delete f.packs.github.files[caller];
  assert.match(gh(await f.run('prepare')).reason, /pilot/);
  assert.equal(f.writes.length, 0);
}
{
  const f = fixture(others);
  f.packs.github.files['dodd.pack.yaml'] = f.packs.github.files['dodd.pack.yaml'].replace('<0.64.0', '<0.62.0');
  assert.match(gh(await f.run('prepare')).reason, /non-adjacent/);
  assert.equal(f.writes.length, 0);
}
console.log('ok: tag-only compatibility, divergent branches, stage behind a manual release');
for (const [why, mutate, expected] of [
  ['stage', p => { p.refs['heads/stage'] = old; }, /refs moved/],
  ['main', p => { p.refs['heads/main'] = old; }, /main moved/],
  ['head', (p, row) => { p.refs['heads/' + row.branch] = old; }, /refs moved/],
  ['tag', p => { p.refs['tags/v0.3.3'] = old; }, /collision/],
  ['draft', p => { p.releases.push({ ...publication('github', 'v0.3.3', 3), draft: true }); }, /collision/],
  ['CI', p => { p.failure = 'failure'; }, /failing checks/],
  ['candidate', p => { p.runs[0].candidate = old; }, /missing successful Checks/],
  ['newer red run', p => { p.runs.unshift({ ...p.runs[0], id: 99, conclusion: 'failure' }); }, /failure/],
  ['newer pending run', p => { p.runs.unshift({ ...p.runs[0], id: 99, status: 'queued', conclusion: null }); }, /pending/],
  ['unreviewed file', (p, row) => { p.snapshots[row.head].extra = 'unreviewed'; }, /unreviewed/],
  ['PR moved', p => { p.prs[0].head.sha = old; }, /PR closed/],
]) {
  const f = fixture(others);
  const report = await f.run('prepare');
  const count = f.writes.length;
  mutate(f.packs.github, gh(report));
  assert.match(gh(await f.run('release', report)).reason, expected, why);
  assert.equal(f.writes.length, count, why);
}
console.log('ok: moved refs, version collisions, checks, wrong matrix and stale green runs');

for (const at of ['pulls/1/merge', 'pulls', 'pulls/2/merge', 'git/refs', 'releases', 'git/refs/heads/stage']) {
  const f = fixture(others);
  const report = await f.run('prepare');
  f.after = (repo, path, method) => {
    if (repo.endsWith('github') && method && path === at) {
      f.after = null;
      throw Error('simulated lost response');
    }
  };
  assert.match(gh(await f.run('release', report)).reason, /lost response/, at);
  const retry = await f.run('release', report);
  assert(retry.ready, JSON.stringify(gh(retry)));
  assert.equal(f.packs.github.prs.length, 2);
  assert.equal(f.packs.github.releases.length, 2);
  assert.equal(f.writes.filter(([, path]) => path === 'releases').length, 1);
}
{
  const f = fixture();
  const report = await f.run('prepare');
  const p = f.packs.github;
  p.partial = true;
  f.packs.widget.failure = 'failure';
  const result = await f.run('release', report);
  assert(!result.ready);
  assert.equal(gh(result).state, 'pending');
  assert.match(gh(result).reason, /SHA256SUMS/);
  assert.equal(result.packs.filter(r => r.state === 'published').length, 3);
  const count = f.writes.length;
  assert.equal(gh(await f.run('release', report)).state, 'pending');
  assert.equal(f.writes.length, count);
  p.releases[1].assets = publication('github', 'v0.3.3', 2).assets;
  f.packs.widget.failure = null;
  assert((await f.run('release', report)).ready);
  p.refs['tags/v0.3.3'] = old;
  assert.match(gh(await f.run('release', report)).reason, /moved tag/);
}
console.log('ok: lost responses at six write boundaries, partial publication, mixed results and recovery');

{
  const f = fixture(others);
  const report = await f.run('prepare');
  f.after = (repo, path) => {
    if (repo.endsWith('github') && path.includes('/check-runs?')) f.candidate = old;
  };
  const result = await f.run('release', report);
  assert(!result.ready && !result.current);
  assert.match(gh(result).reason, /core candidate moved/);
  assert.equal(f.packs.github.prs[0].merged, undefined);
}
{
  const f = fixture(others);
  const report = await f.run('prepare');
  f.after = (repo, path) => {
    if (path === 'pulls/2/merge') {
      const p = f.packs.github;
      p.commits[p.refs['heads/main']].parents[0].sha = old;
    }
  };
  assert.match(gh(await f.run('release', report)).reason, /merge parents/);
  assert.equal(f.packs.github.refs['tags/v0.3.3'], undefined);
}
{
  const f = fixture(others);
  const report = await f.run('prepare');
  const p = f.packs.github;
  p.snapshots[gh(report).head].unrelated = 'do not discard';
  const count = f.writes.length;
  assert.match(gh(await f.run('prepare')).reason, /unexpected compatibility branch/);
  assert.equal(f.writes.length, count);
}
console.log('ok: candidate drift, unexpected merge parents and manual branch changes');
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pack batch '));
  try {
    const file = path.join(dir, 'reviewed.json');
    const f = fixture(others);
    const args = ['0.64', candidate, '--minutes', '0'];
    assert.equal(gh(await run(args, undefined, f.request)).state, 'needed');
    assert.equal(f.writes.length, 0);
    await assert.rejects(run([...args, '--prepare'], undefined, f.request), /GH_TOKEN/);
    const review = await run([...args, '--prepare'], 'fixture', f.request);
    assert.equal(gh(review).state, 'verified', gh(review).reason);
    fs.writeFileSync(file, JSON.stringify(review), { flag: 'wx' });
    const result = await run([...args, '--release', file], 'fixture', f.request);
    assert(result.ready, gh(result).reason);
    assert.equal(gh(result).state, 'published');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
console.log('ok: CLI preview, prepare, saved review and release through the HTTP adapter');
