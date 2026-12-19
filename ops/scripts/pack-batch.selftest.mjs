// Stateful, credential-free GitHub fixture. Run with node ops/scripts/pack-batch.selftest.mjs.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { run } from './pack-batch.mjs';
import { batch } from './lib/pack-batch.mjs';
import { github } from './lib/pack-github.mjs';
import { caller, contract } from './lib/pack-bump.mjs';
import { CORE_REPO } from './lib/release-artifact.mjs';
import catalog from '../../packages/core-lib/src/pack-catalog.json' with { type: 'json' };

const hash = t => createHash('sha1').update(t).digest('hex');
const blob = t => hash(`blob ${Buffer.byteLength(t)}\0${t}`);
const candidate = hash('core'), base = hash('base'), old = hash('prior');
const versions = { 'agent-integration': '0.2.1', github: '0.3.2', widget: '0.4.3',
  'workspace-automation': '0.3.2', 'worktree-monitoring': '0.4.2' };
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
    [caller]: 'name: Pack release\n',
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
    const { refs, snapshots, releases } = p;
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
    if (path === 'releases') return releases;
    throw Error(method + ' ' + path);
  }
  f.request = async (address, options) => {
    assert.equal(options.redirect, 'error');
    const [, repo, path] = /^https:\/\/api\.github\.com\/repos\/(Dodd-Zone\/[\w-]+)\/(.+)$/.exec(address);
    const result = await api(repo, path, options.method, options.body && JSON.parse(options.body));
    return Response.json(result, { status: result === null ? 404 : 200 });
  };
  f.run = () => batch({ api: async (...args) => {
    const response = await api(...args);
    return structuredClone(response);
  }, target: f.target, candidate: f.candidate });
  return f;
}

const gh = report => report.packs.find(p => p.id === 'github');
const good = (report, state) => assert.deepEqual(report.packs.map(p => p.reason || p.state),
  Object.keys(versions).map(() => state));
await assert.rejects(github(null, assert.fail)('test', 'test', 'POST'), /read-only/);
{
  const f = fixture();
  const report = await f.run();
  good(report, 'needed');
  assert.equal(gh(report).range, '>=0.60.0 <0.65.0');
  assert.equal(f.writes.length, 0);
  f.target = '0.64.1';
  good(await f.run(), 'patch has no compatible release, manual inspection required');
  assert.equal(f.writes.length, 0);
  f.candidate = 'stage';
  await assert.rejects(f.run(), /full commit SHA/);
  f.candidate = candidate;
  f.catalog = { packs: {} };
  await assert.rejects(f.run(), /catalog differs/);
  assert.equal(f.writes.length, 0);
}
const others = Object.keys(versions).filter(id => id !== 'github');
{
  const f = fixture(others);
  const p = f.packs.github;
  p.releases.length = 0;
  p.refs['heads/stage'] = old;
  f.target = '0.63.0';
  const manual = gh(await f.run());
  assert.equal(manual.state, 'pending', manual.reason);
  assert.equal(manual.tag, 'v' + versions.github);
  assert.match(manual.reason, /compatible tag/);
  assert.equal(f.writes.length, 0);
  f.target = '0.64.0';
  p.diverged = true;
  assert.match(gh(await f.run()).reason, /diverged/);
  assert.equal(f.writes.length, 0);
  p.diverged = false;
  assert.equal(gh(await f.run()).state, 'needed');
}
{
  const f = fixture(others);
  delete f.packs.github.files[caller];
  assert.match(gh(await f.run()).reason, /pilot/);
  assert.equal(f.writes.length, 0);
}
{
  const f = fixture(others);
  f.packs.github.files['dodd.pack.yaml'] = f.packs.github.files['dodd.pack.yaml'].replace('<0.64.0', '<0.62.0');
  assert.match(gh(await f.run()).reason, /non-adjacent/);
  assert.equal(f.writes.length, 0);
}
const preview = fixture(['widget']);
assert.equal((await run(['0.64', candidate], undefined, preview.request)).packs.find(p => p.id === 'widget').state, 'compatible');
assert.equal(preview.writes.length, 0);
console.log('ok: read-only CLI, five layouts, patch, manual tags, range gap, drift and missing caller');
