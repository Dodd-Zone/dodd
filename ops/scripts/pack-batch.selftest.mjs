// Stateful, credential-free GitHub fixture. Run with node ops/scripts/pack-batch.selftest.mjs.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { exitCode, ghOwnerToken, run } from './pack-batch.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { batch } from './lib/pack-batch.mjs';
import { github, list } from './lib/pack-github.mjs';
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
    tags: { [tag]: { sha: hash('tag' + id), commit: base, message: `Dodd ${id} pack ${version}` } }, tagRefs: [], prs: [], runs: [], releases: [publication(id, tag, 1)] };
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
  const repoOf = p => 'Dodd-Zone/' + catalog.packs[p.id].repo;
  const ptr = (p, name) => ({ ref: name, sha: p.refs['heads/' + name], repo: { full_name: repoOf(p) } });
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
      if (path === 'git/ref/heads/stage') return { object: { type: 'commit', sha: f.tip || f.candidate } };
      if (path === 'git/commits/' + f.candidate) return { committer: { date: '2026-12-17T00:00:00Z' } };
      assert.equal(query.get('ref'), f.candidate);
      if (path.endsWith('/pack-catalog.json')) return file(JSON.stringify(f.catalog || catalog));
      return file(JSON.stringify({ version: f.target }));
    }
    const p = packs[repo.split('dodd-pack-')[1]];
    assert.equal(repo, 'Dodd-Zone/' + catalog.packs[p.id].repo);
    const { refs, snapshots, prs, runs, releases, commits, trees } = p;
    if (path.startsWith('git/ref/tags/') && p.tags[path.slice(13)]) return { object: { type: 'tag', sha: p.tags[path.slice(13)].sha } };
    if (path.startsWith('git/tags/') && method === 'GET') {
      const t = Object.values(p.tags).find(t => t.sha === path.slice(9));
      return { message: t.message, object: { type: 'commit', sha: t.commit } };
    }
    if (path === 'git/tags') {
      const sha = hash(JSON.stringify(data));
      p.objects = { ...p.objects, [sha]: data };
      return { sha };
    }
    if (path.startsWith('git/ref/')) {
      const value = refs[path.slice(8)];
      return value ? { object: { type: 'commit', sha: value } } : null;
    }
    if (path === 'tags') return [...Object.keys(refs).filter(k => k.startsWith('tags/')).map(k => k.slice(5)), ...(p.ghost || [])].map(name => ({ name }));
    if (path.startsWith('contents/')) return file(snapshots[query.get('ref')][path.slice(9)]);
    if (p.compare && path === `compare/${p.compare.main}...${p.compare.stage}`) return { status: p.compare.status, merge_base_commit: { sha: p.compare.base } };
    if (path === 'compare/' + base + '...' + old) return { status: 'behind', merge_base_commit: { sha: old } };
    if (path.startsWith('compare/')) {
      const from = path.slice(8, 48);
      return { status: p.offMain === from ? 'diverged' : 'ahead', merge_base_commit: { sha: from } };
    }
    if (path.startsWith('git/trees/')) {
      // Like GitHub: a commit SHA resolves to its tree, but `sha` echoes the SHA that was asked for.
      const sha = path.slice(10);
      const files = trees[sha] || snapshots[sha] || Object.values(snapshots).find(f => hash(JSON.stringify(f)) === sha);
      return { sha, tree: Object.entries(files).map(([path, text]) =>
        ({ path, type: 'blob', mode: '100644', sha: blob(text) })) };
    }
    if (path === 'git/trees') {
      const files = { ...(trees[data.base_tree] || Object.values(snapshots).find(f => hash(JSON.stringify(f)) === data.base_tree)) };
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
    if (path.startsWith('git/commits/')) {
      // GitHub's shape: tree and parents are objects. Seeded commits have only a snapshot.
      const sha = path.slice(12), c = commits[sha];
      if (!c) return snapshots[sha] ? { sha, tree: { sha: hash(JSON.stringify(snapshots[sha])) }, parents: [] } : null;
      if (typeof c.tree !== 'string') return c;
      return { ...c, sha, tree: { sha: c.tree }, parents: c.parents.map(p => ({ sha: p })) };
    }
    if (path === 'git/refs' || path.startsWith('git/refs/')) {
      const name = path === 'git/refs' ? data.ref.slice(5) : path.slice(9);
      if (method === 'POST' && refs[name]) throw Error('POST git/refs returned HTTP 422');
      if (method !== 'POST') assert.equal(data.force, false);
      if (name.startsWith('tags/')) {
        const object = p.objects[data.sha];
        p.tags[name.slice(5)] = { sha: data.sha, commit: object.object, message: object.message };
        p.tagRefs.push(name);
        refs[name] = object.object;
        return {};
      }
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
      const pr = { ...data, number: prs.length + 1, state: 'open', head: ptr(p, data.head), base: ptr(p, data.base) };
      prs.push(pr);
      start(p, 'ci.yml', 'pull_request', data.head, pr.head.sha, pr);
      return pr;
    }
    if (path.startsWith('pulls/')) {
      const pr = prs[Number(path.split('/')[1]) - 1];
      if (method === 'PATCH') Object.assign(pr, data);
      if (method === 'PUT') throw Error('the command must never merge');
      return pr;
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
    if (path.startsWith('releases/tags/')) return releases.find(r => r.tag_name === path.slice(14)) || null;
    if (path === 'releases') {
      if (method !== 'GET') throw Error('a tag release must not create a GitHub Release');
      return releases;
    }
    throw Error(method + ' ' + path);
  }
  // The maintainer's merge button: the command itself never merges.
  f.merge = (id, base) => {
    const p = packs[id];
    for (const pr of p.prs.filter(pr => pr.base.ref === base && !pr.merged)) {
      const sha = hash('merge' + pr.head.sha + base);
      p.snapshots[sha] = p.snapshots[pr.head.sha];
      p.commits[sha] = { tree: { sha: hash(JSON.stringify(p.snapshots[sha])) }, parents: [ptr(p, base), pr.head] };
      Object.assign(pr, { merged: true, state: 'closed', merge_commit_sha: sha });
      // GitHub lists a run's pull requests only while they are open.
      for (const run of p.runs) run.pull_requests = run.pull_requests.filter(open => open.number !== pr.number);
      p.refs['heads/' + base] = sha;
      if (base === 'main') start(p, 'ci.yml', 'push', base, sha);
    }
  };
  f.mergeAll = base => Object.keys(packs).forEach(id => f.merge(id, base));
  // Which credential each HTTP call carried, and who those credentials are: only the owner's is a user with admin.
  f.calls = [];
  f.users = { 'Bearer owner-token': { login: 'owner', type: 'User', admin: true } };
  f.request = async (address, options) => {
    assert.equal(options.redirect, 'error');
    const auth = options.headers.Authorization;
    f.calls.push({ url: address.slice('https://api.github.com/'.length), method: options.method, auth, body: options.body && JSON.parse(options.body) });
    if (address === 'https://api.github.com/user') {
      return f.users[auth] ? Response.json({ login: f.users[auth].login, type: f.users[auth].type }) : new Response('{}', { status: 403 });
    }
    const [, repo, path = ''] = /^https:\/\/api\.github\.com\/repos\/(Dodd-Zone\/[\w-]+)(?:\/(.+))?$/.exec(address);
    if (!path) return Response.json({ full_name: repo, permissions: { admin: Boolean(f.users[auth]?.admin) } });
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
  const count = f.writes.length;
  // The command prepares and stops: every merge below is the maintainer's.
  assert.match(gh(await f.run('release', report)).reason, /compatibility PR #1 awaits a maintainer merge/);
  assert.equal(f.writes.length, count);
  f.mergeAll('stage');
  const opened = await f.run('release', report);
  assert.match(gh(opened).reason, /release PR #2 awaits a maintainer merge/);
  assert(!opened.ready);
  f.mergeAll('main');
  const result = await f.run('release', report);
  assert(result.ready, JSON.stringify(result.packs.map(p => p.reason)));
  assert.equal(result.packs.filter(p => p.state === 'published').length, 4);
  // Release mechanism A: one annotated tag per pack on the Release PR's merge commit, and no GitHub Release.
  assert.equal(f.writes.filter(([, path]) => path === 'releases').length, 0);
  assert.equal(f.writes.filter(([, path, method]) => path.endsWith('/merge') || method === 'PUT').length, 0);
  assert.equal(f.writes.filter(([, path]) => path === 'git/tags').length, 4);
  const tag = f.packs.github.tags['v0.3.3'];
  assert.equal(tag.commit, f.packs.github.refs['heads/main']);
  assert.equal(tag.message, 'Dodd github pack 0.3.3');
  assert.equal(f.packs.widget.tags['v0.4.3'].commit, base);
  const done = f.writes.length;
  assert((await f.run('release', report)).ready);
  assert.equal(f.writes.length, done);
  f.target = '0.64.2';
  good(await f.run('prepare'), 'compatible');
  assert.equal(f.writes.length, done);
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
  // A v<version> tag on main is a release: no Release object is needed.
  const manual = gh(await f.run('prepare'));
  assert.equal(manual.state, 'compatible', manual.reason);
  assert.equal(manual.tag, 'v' + versions.github);
  assert.equal(f.writes.length, 0);
  // A lightweight tag never counts as a release (and the pack is not bumped again either).
  delete p.tags['v' + versions.github];
  const ignored = gh(await f.run('prepare'));
  assert.match(ignored.reason, /release pending/);
  assert.match(ignored.warnings[0], /lightweight tag v0\.3\.2 is ignored/);
  assert.equal(f.writes.length, 0);
  f.target = '0.64.0';
  const report = await f.run('prepare');
  const row = gh(report);
  assert.equal(row.state, 'verified', row.reason);
  assert.deepEqual(p.commits[row.head].parents, [base]);
  assert.equal(p.prs[0].base.ref, 'stage');
  assert.equal(p.refs['heads/stage'], old);
  assert.match(gh(await f.run('release', report)).reason, /awaits a maintainer merge/);
  f.merge('github', 'stage');
  assert.match(gh(await f.run('release', report)).reason, /release PR #2 awaits/);
  assert.equal(p.prs[1].head.ref, 'stage');
  assert.equal(p.prs[1].base.ref, 'main');
  f.merge('github', 'main');
  assert((await f.run('release', report)).ready);
  assert.equal(p.tags['v0.3.3'].commit, p.refs['heads/main']);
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
{
  // Only the newest tag counts: an older one that covers the target is not a release of it.
  const f = fixture(others);
  const p = f.packs.github;
  const older = { ...p.files, 'dodd.pack.yaml': p.files['dodd.pack.yaml'].replace('0.3.2', '0.3.1').replace('<0.64.0', '<0.65.0') };
  p.snapshots[old] = older;
  p.refs['tags/v0.3.1'] = old;
  p.tags['v0.3.1'] = { sha: hash('older'), commit: old, message: 'Dodd github pack 0.3.1' };
  assert.equal(gh(await f.run('preview')).state, 'needed');
  // The ancestry guard: a tag outside main is refused, and so is a tag whose manifest differs.
  p.refs['heads/main'] = hash('later');
  p.offMain = base;
  assert.match(gh(await f.run('preview')).reason, /not on expected branch/);
  p.offMain = null;
  p.snapshots[base] = { ...p.files, 'dodd.pack.yaml': p.files['dodd.pack.yaml'].replace('0.3.2', '0.3.9') };
  assert.match(gh(await f.run('preview')).reason, /tag and manifest differ/);
  assert.equal(f.writes.length, 0);
}
{
  // The real shape of a pack after a release: stage is a strict ancestor of main, two commits behind.
  const f = fixture(others);
  const p = f.packs.github;
  const main = hash('release-merge'), stage = hash('stage-tip');
  p.snapshots[stage] = p.files;
  p.snapshots[main] = { ...p.files, 'changelog/0.3.2.md': 'released\n' };
  Object.assign(p.refs, { 'heads/main': main, 'heads/stage': stage });
  p.compare = { main, stage, status: 'behind', base: stage };
  const row = gh(await f.run('prepare'));
  assert.equal(row.state, 'verified', row.reason);
  assert.deepEqual(p.commits[row.head].parents, [main]);
  assert(p.snapshots[row.head]['changelog/0.3.2.md']);
  assert.equal(p.refs['heads/stage'], stage);
}
// Stage moved on after a release merged into main: both hold commits the other lacks.
function fork(mainFiles, stageFiles) {
  const f = fixture(others);
  const p = f.packs.github;
  const main = hash('release-merge'), stage = hash('stage-work');
  const make = extra => Object.fromEntries(Object.entries(extra).map(([k, v]) => [k, typeof v === 'function' ? v(p.files[k]) : v]));
  p.snapshots[main] = { ...p.files, ...make(mainFiles) };
  p.snapshots[stage] = { ...p.files, ...make(stageFiles) };
  Object.assign(p.refs, { 'heads/main': main, 'heads/stage': stage });
  p.compare = { main, stage, status: 'diverged', base };
  return { f, p, main, stage };
}
{
  const { f, p, main, stage } = fork({ 'changelog/0.3.2.md': 'released\n' }, { 'src/feature.js': 'work\n' });
  const report = await f.run('prepare');
  const row = gh(report);
  assert.equal(row.state, 'verified', row.reason);
  // Main's release bookkeeping is merged into the compat commit, which has both parents and keeps stage's work.
  assert.deepEqual(p.commits[row.head].parents, [stage, main]);
  const files = p.snapshots[row.head];
  assert.equal(files['src/feature.js'], 'work\n');
  assert(files['changelog/0.3.2.md'] && files['changelog/0.3.3.md']);
  assert.equal(JSON.parse(files['package.json']).version, '0.3.3');
  // It publishes like any other: the maintainer merges, the Release PR's merge commit is tagged.
  f.merge('github', 'stage');
  await f.run('release', report);
  f.merge('github', 'main');
  assert((await f.run('release', report)).ready);
  assert.equal(p.tags['v0.3.3'].commit, p.refs['heads/main']);
}
for (const [why, mainFiles, stageFiles, expected] of [
  ['non-release content on main', { 'src/hotfix.js': 'x\n' }, { 'src/feature.js': 'work\n' }, /diverged, reconcile first: main changed src\/hotfix\.js/],
  ['manifest range changed on main', { 'dodd.pack.yaml': t => t.replace('<0.64.0', '<0.65.0') }, {}, /main changed dodd\.pack\.yaml/],
  ['contract table changed on main', { [contract]: t => t + '// x\n' }, {}, /main changed scripts\/contract/],
  ['pilot caller changed on main', { [caller]: t => t + '# x\n' }, {}, /main changed \.github\/workflows\/pack-release\.yml/],
  ['both changed a release file', { 'CHANGELOG.md': '# Changelog\n\nmain\n' }, { 'CHANGELOG.md': '# Changelog\n\nstage\n' }, /both changed CHANGELOG\.md/],
]) {
  const { f } = fork(mainFiles, stageFiles);
  assert.match(gh(await f.run('prepare')).reason, expected, why);
  assert.equal(f.writes.length, 0, why);
}
{
  // A version-field change of the two manifests (parsed, so a comment is not a difference) is release bookkeeping, and the files taken from main are reported.
  const { f, p } = fork({ 'package.json': t => t.replace('0.3.2', '0.3.4'), 'dodd.pack.yaml': t => t.replace('version: 0.3.2', 'version: 0.3.4') + '# release note\n' },
    { 'src/feature.js': 'work\n' });
  const row = gh(await f.run('prepare'));
  assert.equal(row.state, 'verified', row.reason);
  assert.equal(row.version, '0.3.5');
  assert.deepEqual(row.fromMain, ['dodd.pack.yaml', 'package.json']);
}
console.log('ok: tag-only compatibility, stage behind or diverged from main, tag guards');
const push = p => p.runs.find(r => r.file === 'ci.yml' && r.event === 'push');
const tagWrites = f => f.writes.filter(([, path, , data]) => path === 'git/refs' && data.ref.startsWith('refs/tags/')).length;
// Merge as the maintainer would: the compatibility PRs, then (after the command opens them) the Release PRs.
async function toRelease(f, report) {
  f.mergeAll('stage');
  await f.run('release', report);
  f.mergeAll('main');
}
for (const [why, phase, mutate, expected] of [
  ['unreviewed file', 'stage', (p, row) => { p.snapshots[row.head].extra = 'unreviewed'; }, /unreviewed/],
  ['PR moved', 'stage', p => { p.prs[0].head.sha = old; }, /PR closed/],
  ['stage', 'stage', p => { p.refs['heads/stage'] = old; }, /stage moved/],
  ['main', 'stage', p => { p.refs['heads/main'] = old; }, /main moved/],
  ['tag', 'stage', p => { p.refs['tags/v0.3.3'] = old; }, /collision/],
  ['draft', 'stage', p => { p.releases.push({ ...publication('github', 'v0.3.3', 3), draft: true }); }, /collision/],
  ['CI', 'main', p => { p.failure = 'failure'; }, /failing checks/],
  ['newer red run', 'main', p => { p.runs.unshift({ ...push(p), id: 9999, conclusion: 'failure' }); }, /failure/],
  ['newer pending run', 'main', p => { p.runs.unshift({ ...push(p), id: 9999, status: 'queued', conclusion: null }); }, /pending/],
]) {
  const f = fixture(others);
  const report = await f.run('prepare');
  f.merge('github', 'stage');
  if (phase === 'main') {
    await f.run('release', report);
    f.merge('github', 'main');
  }
  const count = f.writes.length;
  mutate(f.packs.github, gh(report));
  assert.match(gh(await f.run('release', report)).reason, expected, why);
  assert.equal(f.writes.length, count, why);
}
console.log('ok: moved refs, version collisions, checks, wrong matrix and stale green runs');

for (const at of ['pulls', 'git/tags', 'git/refs']) {
  const f = fixture(others);
  const report = await f.run('prepare');
  const p = f.packs.github;
  const lose = async () => {
    f.after = (repo, path, method) => {
      if (repo.endsWith('github') && method && path === at) {
        f.after = null;
        throw Error('simulated lost response');
      }
    };
    const row = gh(await f.run('release', report));
    // A lost tag-ref response is recovered at once: the tag is there, so the same call accepts it.
    assert(/lost response/.test(row.reason) || at === 'git/refs' && row.state === 'published', at + ' ' + row.reason);
  };
  f.merge('github', 'stage');
  if (at === 'pulls') await lose();
  assert.match(gh(await f.run('release', report)).reason, /release PR #2 awaits/, at);
  f.merge('github', 'main');
  if (at !== 'pulls') await lose();
  const retry = await f.run('release', report);
  assert(retry.ready, JSON.stringify(gh(retry)));
  assert.equal(p.prs.length, 2, at);
  assert.equal(tagWrites(f), 1, at);
  assert.equal(p.tagRefs.length, 1, at);
  assert.equal(p.tags['v0.3.3'].commit, p.refs['heads/main']);
}
{
  const f = fixture();
  const report = await f.run('prepare');
  await toRelease(f, report);
  f.packs.widget.failure = 'failure';
  const result = await f.run('release', report);
  assert(!result.ready);
  assert.match(result.packs.find(p => p.id === 'widget').reason, /failing checks/);
  assert.equal(result.packs.filter(r => r.state === 'published').length, 4);
  const count = f.writes.length;
  assert.equal((await f.run('release', report)).packs.filter(r => r.state === 'published').length, 4);
  assert.equal(f.writes.length, count);
  f.packs.widget.failure = null;
  assert((await f.run('release', report)).ready);
  f.packs.github.tags['v0.3.3'].commit = old;
  assert.match(gh(await f.run('release', report)).reason, /another commit/);
}
console.log('ok: lost responses at three write boundaries, mixed results and recovery');

// A tag that is already there is never moved or replaced.
for (const [why, mutate] of [
  ['another commit', p => { p.tags['v0.3.3'] = { sha: hash('t'), commit: old, message: 'x' }; p.refs['tags/v0.3.3'] = old; }],
  ['lightweight', p => { p.refs['tags/v0.3.3'] = p.refs['heads/main']; }],
  ['foreign text', p => { p.tags['v0.3.3'] = { sha: hash('t'), commit: p.refs['heads/main'], message: 'not ours' }; p.refs['tags/v0.3.3'] = p.refs['heads/main']; }],
]) {
  const f = fixture(others);
  const report = await f.run('prepare');
  await toRelease(f, report);
  const p = f.packs.github;
  mutate(p);
  const count = f.writes.length;
  assert.match(gh(await f.run('release', report)).reason, /another commit, is not annotated or has other text/, why);
  assert.equal(f.writes.length, count, why);
}
{
  // Main moved after the maintainer merged: the tag goes on the Release PR's merge commit, not on main's tip.
  const f = fixture(others);
  const report = await f.run('prepare');
  await toRelease(f, report);
  const p = f.packs.github;
  const merge = p.refs['heads/main'];
  p.refs['heads/main'] = hash('later');
  assert((await f.run('release', report)).ready);
  assert.equal(p.tags['v0.3.3'].commit, merge);
  // ... and only while that commit is still on main.
  const g = fixture(others);
  const again = await g.run('prepare');
  await toRelease(g, again);
  g.packs.github.offMain = g.packs.github.refs['heads/main'];
  g.packs.github.refs['heads/main'] = hash('later');
  assert.match(gh(await g.run('release', again)).reason, /not on expected branch/);
  assert.equal(g.packs.github.tags['v0.3.3'], undefined);
}
{
  // Two runs at once make one tag.
  const f = fixture(others);
  const report = await f.run('prepare');
  await toRelease(f, report);
  const [a, b] = await Promise.all([f.run('release', report), f.run('release', report)]);
  assert(a.ready && b.ready, JSON.stringify([gh(a), gh(b)]));
  assert.equal(f.packs.github.tagRefs.length, 1);
  const count = f.writes.length;
  assert((await f.run('release', report)).ready);
  assert.equal(f.writes.length, count);
}
{
  // An annotated tag with the right text on the right commit, made by someone else, is accepted as ours.
  const f = fixture(others);
  const report = await f.run('prepare');
  await toRelease(f, report);
  const p = f.packs.github;
  p.tags['v0.3.3'] = { sha: hash('t'), commit: p.refs['heads/main'], message: 'Dodd github pack 0.3.3\n' };
  p.refs['tags/v0.3.3'] = p.refs['heads/main'];
  assert((await f.run('release', report)).ready);
  assert.equal(tagWrites(f), 0);
}
{
  // A listed tag whose ref is gone is a clear error, not a crash.
  const f = fixture(others);
  f.packs.github.ghost = ['v0.3.9'];
  assert.match(gh(await f.run('preview')).reason, /tag disappeared: v0\.3\.9/);
}
// The release re-reads the rehearsal and CI for the reviewed head: a saved report is not proof.
for (const [why, mutate, expected] of [
  ['red rehearsal', p => p.runs.filter(r => r.file === 'pack-release.yml').forEach(r => { r.conclusion = 'failure'; }), /failure/],
  ['missing rehearsal', p => { p.runs = p.runs.filter(r => r.file !== 'pack-release.yml'); }, /pending/],
  ['rehearsal on another core', p => p.runs.filter(r => r.file === 'pack-release.yml').forEach(r => { r.candidate = old; }), /missing successful Checks/],
]) {
  const f = fixture(others);
  const report = await f.run('prepare');
  await toRelease(f, report);
  mutate(f.packs.github);
  const count = f.writes.length;
  assert.match(gh(await f.run('release', report)).reason, expected, why);
  assert.equal(f.writes.length, count, why);
  assert.equal(f.packs.github.tags['v0.3.3'], undefined, why);
}
// A merge commit with the right parents but another tree is refused, for either PR.
for (const base of ['stage', 'main']) {
  const f = fixture(others);
  const report = await f.run('prepare');
  f.merge('github', 'stage');
  if (base === 'main') {
    await f.run('release', report);
    f.merge('github', 'main');
  }
  const p = f.packs.github;
  p.commits[p.refs['heads/' + base]].tree.sha = hash('another tree');
  assert.match(gh(await f.run('release', report)).reason, /merge parents or tree/, base);
  assert.equal(p.tags['v0.3.3'], undefined, base);
}
// git/trees/<commit> echoes the commit SHA, so a row must record the head's real tree, which the merge keeps.
{
  const f = fixture(others);
  const row = gh(await f.run('prepare'));
  const p = f.packs.github;
  assert.notEqual(row.tree, row.head);
  assert.equal(row.tree, hash(JSON.stringify(p.snapshots[row.head])));
  f.merge('github', 'stage');
  assert.equal(p.commits[p.refs['heads/stage']].tree.sha, row.tree);
}
console.log('ok: existing tags, main moved after the merge, double run');

{
  const f = fixture(others);
  const report = await f.run('prepare');
  await toRelease(f, report);
  f.after = (repo, path) => {
    if (repo.endsWith('github') && path.includes('/check-runs?')) f.candidate = old;
  };
  const result = await f.run('release', report);
  assert(!result.ready && !result.current);
  assert.match(gh(result).reason, /core candidate moved/);
  assert.equal(f.packs.github.tags['v0.3.3'], undefined);
}
{
  // The start guard refuses before anything is read from a pack.
  const f = fixture(others);
  f.tip = old;
  await assert.rejects(f.run('prepare'), /core candidate moved/);
  assert.equal(f.writes.length, 0);
}
{
  const f = fixture(others);
  const report = await f.run('prepare');
  f.merge('github', 'stage');
  await f.run('release', report);
  f.merge('github', 'main');
  const p = f.packs.github;
  p.commits[p.refs['heads/main']].parents[0].sha = old;
  assert.match(gh(await f.run('release', report)).reason, /merge parents/);
  assert.equal(p.tags['v0.3.3'], undefined);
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
  // The tag is the one publication write: a tag object, then a v<semver> ref to that object and no other.
  const made = 'a'.repeat(40);
  const tagApi = github('token', true, async () => Response.json({ sha: made }, { status: 201 }), 'owner');
  const object = { tag: 'v1.2.3', message: 'Dodd github pack 1.2.3', object: base, type: 'commit' };
  const tag = (name, sha) => tagApi(repo, 'git/refs', 'POST', { ref: 'refs/tags/' + name, sha });
  await assert.rejects(tag('v1.2.3', made), /not allowed/);
  await tagApi(repo, 'git/tags', 'POST', object);
  await tag('v1.2.3', made);
  for (const [name, sha] of [['v1.2.3', 'b'.repeat(40)], ['v1.2.4', made], ['v01.2.3', made], ['v1.2', made], ['latest', made]]) {
    await assert.rejects(tag(name, sha), /not allowed/, name);
  }
  await assert.rejects(tagApi(repo, 'git/tags', 'POST', { ...object, type: 'tree' }), /not allowed/);
  await assert.rejects(list(async () => Array(100).fill({}), 'tags'), /too many pages/);
}
{
  // The host range may only advance by one minor: a range that already covers the target is refused.
  const input = compatible => { const { files } = pack('github', compatible); return { id: 'github', target: '0.64.0', candidate,
    date: '2026-12-17', paths: new Set(Object.keys(files)), read: async p => files[p] }; };
  await assert.rejects(bump(input(true)), /non-adjacent/);
  assert.equal((await bump(input(false))).range, '>=0.60.0 <0.65.0');
}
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
    const release = () => run([...args, '--release', file], 'fixture', f.request, () => 'owner-token');
    assert.equal(gh(await release()).state, 'pending');
    f.merge('github', 'stage');
    assert.equal(gh(await release()).state, 'pending');
    f.merge('github', 'main');
    const result = await release();
    assert(result.ready, gh(result).reason);
    assert.equal(gh(result).state, 'published');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
console.log('ok: CLI preview, prepare, saved review and release through the HTTP adapter');

{
  // Release tags are made with the owner's own gh login. The App token keeps every other write.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pack batch '));
  try {
    const file = path.join(dir, 'reviewed.json');
    const f = fixture(others);
    const args = ['0.64', candidate, '--minutes', '0'];
    const review = await run([...args, '--prepare'], 'app-token', f.request);
    fs.writeFileSync(file, JSON.stringify(review), { flag: 'wx' });
    const release = owner => run([...args, '--release', file], 'app-token', f.request, owner);
    // The tag step: a tag object, then a refs/tags ref.
    const isTag = call => call.method === 'POST' && (call.url.endsWith('/git/tags') || call.body?.ref?.startsWith('refs/tags/'));
    const writesNow = () => f.writes.length;
    // No owner login, a non-user token or a non-admin: stop before anything is opened or tagged.
    for (const [why, owner, expected] of [
      ['no gh login', () => null, /gh auth login/],
      ['an App token', () => 'app-token', /refused by GET user/],
      ['a user without admin', () => 'reader-token', /not an admin/],
      ['a bot login', () => 'bot-token', /not a user login/],
    ]) {
      f.users['Bearer reader-token'] = { login: 'reader', type: 'User', admin: false };
      f.users['Bearer bot-token'] = { login: 'helper[bot]', type: 'Bot', admin: true };
      const before = writesNow();
      f.calls.length = 0;
      await assert.rejects(release(owner), expected, why);
      assert.equal(writesNow(), before, why);
      assert(!f.calls.some(c => c.method !== 'GET'), why);
    }
    f.merge('github', 'stage');
    assert.equal(gh(await release(() => 'owner-token')).state, 'pending');
    f.merge('github', 'main');
    // Keep the calls of the run that opened the Release PR: they are the non-tag writes checked below.
    const result = await release(() => 'owner-token');
    assert.equal(gh(result).state, 'published', gh(result).reason);
    const post = f.calls.filter(c => c.method !== 'GET');
    const tags = post.filter(isTag);
    assert.equal(tags.length, 2, 'one tag object and one tag ref');
    assert(tags.every(c => c.auth === 'Bearer owner-token'), 'the tag step uses the owner login');
    const otherWrites = post.filter(c => !tags.includes(c));
    assert(otherWrites.some(c => c.url.endsWith('/pulls')), 'the Release PR is among the other writes');
    assert(otherWrites.every(c => c.auth === 'Bearer app-token'), 'every other write uses the App token');
    assert(f.calls.filter(c => c.auth === 'Bearer owner-token').every(c => /^(user|repos\/[^/]+\/[^/]+)$/.test(c.url) || tags.includes(c)),
      'the owner login is used for the check and the tag only');
    assert(!f.calls.some(c => c.url === 'user' && c.auth === 'Bearer app-token'));
    // The owner's token is gh's own login: an ambient GH_TOKEN (the App token) is never passed to `gh auth token`.
    const stub = path.join(dir, 'gh-stub.mjs');
    fs.writeFileSync(stub, "const a = process.argv.slice(2).join(' ');\n" +
      "if (a !== 'auth token --hostname github.com' || process.env.GH_TOKEN || process.env.GITHUB_TOKEN) process.exit(1);\n" +
      "console.log(process.env.STUB_LOGIN ?? '');\n");
    const ambient = { DODD_GH_BIN: stub, GH_TOKEN: 'app-token', GITHUB_TOKEN: 'app-token', STUB_LOGIN: 'owner-token' };
    assert.equal(ghOwnerToken(ambient), 'owner-token');
    assert.equal(ghOwnerToken({ ...ambient, STUB_LOGIN: '' }), null);
    // The adapter itself refuses a tag write when it holds no owner token.
    const bare = github('app-token', true, assert.fail);
    for (const [url, data] of [['git/tags', { tag: 'v0.3.3', message: 'm', object: candidate, type: 'commit' }],
      ['git/refs', { ref: 'refs/tags/v0.3.3', sha: candidate }]]) {
      await assert.rejects(bare('Dodd-Zone/dodd-pack-github', url, 'POST', data), /owner|not allowed/);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
console.log('ok: release tags use the owner login, the App token keeps the other writes');

{
  // An adopted pack is not in the catalog: its own range decides whether the target breaks it.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pack batch '));
  try {
    const manifest = core => {
      const file = path.join(dir, core.replace(/\W/g, '') + '.yaml');
      fs.writeFileSync(file, `schema: dodd.pack/1\nid: cloudflare\nversion: 0.5.2\npackApi: 1\nhost:\n  core: "${core}"\n`);
      return file;
    };
    const f = fixture(Object.keys(versions));
    const args = ['0.64', candidate, '--minutes', '0'];
    const clear = await run(args, undefined, f.request);
    assert(clear.ready && exitCode(clear) === 0);
    const blocked = await run([...args, '--adopted', manifest('>=0.60.0 <0.64.0')], undefined, f.request);
    assert(!blocked.ready && exitCode(blocked) === 1);
    assert.deepEqual(blocked.adopted, [{ id: 'cloudflare', version: '0.5.2', range: '>=0.60.0 <0.64.0', compatible: false }]);
    const widened = await run([...args, '--adopted', manifest('>=0.60.0 <0.65.0')], undefined, f.request);
    assert(widened.ready && exitCode(widened) === 0);
    await assert.rejects(run([...args, '--adopted', path.join(dir, 'missing.yaml')], undefined, f.request), /invalid adopted manifest/);
    // Not ready is a non-zero exit even when no pack failed: needed and moved candidates count.
    const needed = await run(args, undefined, fixture().request);
    assert.equal(gh(needed).state, 'needed');
    assert.equal(exitCode(needed), 1);
    assert.equal(exitCode({ ...clear, current: false }), 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
console.log('ok: adopted pack ranges and exit codes');
