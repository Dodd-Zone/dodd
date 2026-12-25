// Serial offline producer and consumer fixtures. No checkout, profile or GitHub token needed.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync, gunzipSync } from 'node:zlib';
import { buildPack } from './build-pack-artifact.mjs';
import { checkPackPaths, verifyPackAssets } from './lib/pack-artifact.mjs';
import { verifyTree, writeEntries } from './lib/release-artifact.mjs';
import { fetchRelease } from './lib/release-fetch.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pack fixture '));
const dir = path.join(root, 'pack');
const out = path.join(root, 'assets');
const repo = 'Dodd-Zone/dodd-pack-github';
const tag = 'v1.2.3';
const hash = (b) => createHash('sha256').update(b).digest('hex');
const fresh = (pairs) => hash(JSON.stringify(pairs.map(([p, text]) => [p, hash(text)])));
const dist = fresh([['job.mjs', '#!/usr/bin/env node\n']]);
const git = (...args) => execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture',
  '-c', 'core.autocrlf=false', ...args], { cwd: dir, encoding: 'utf8', windowsHide: true, stdio: 'pipe' }).trim();
const file = (p, bytes) => fs.writeFileSync(path.join(dir, p), bytes);
try {
  process.env.GIT_CONFIG_GLOBAL = process.platform === 'win32' ? 'NUL' : '/dev/null';
  process.env.GIT_CONFIG_NOSYSTEM = '1';
  fs.mkdirSync(dir);
  git('init', '-q', '-b', 'main');
  git('remote', 'add', 'origin', 'https://github.com/' + repo);
  fs.mkdirSync(path.join(dir, 'dist'));
  file('dist/job.mjs', '#!/usr/bin/env node\n');
  file('package.json', JSON.stringify({ name: '@dodd/github', version: '1.2.3' }));
  file('dodd.pack.yaml', [
    'schema: dodd.pack/1', 'id: github', 'version: 1.2.3', 'label: Fixture', 'packApi: 1',
    'platforms: [win32]', 'host: { core: ">=0.61.0 <0.62.0" }', 'requires: { capabilities: [] }',
    'contributions: [{ id: job, type: command, entry: dist/job.mjs }]', '',
  ].join('\n'));
  git('add', '.');
  git('commit', '-qm', 'fixture');
  const commit = git('rev-parse', 'HEAD');
  const options = { dir, out, repo, tag, commit, dist };
  const build = (changes = {}) => buildPack({ ...options, ...changes });
  git('update-ref', 'refs/remotes/origin/main', commit);
  await assert.rejects(build(), /refs\/tags/);
  git('tag', '-a', tag, '-m', 'annotated');
  file('.env', 'ignored');
  file('dist/job.mjs', 'dirty checkout');
  const m = await build();
  assert.equal(m.files.length, 3);
  assert.equal(m.files[0].mode, '0755');
  assert.equal(m.platform, null);
  assert.equal(m.arch, null);
  assert.equal(m.sourceDateEpoch, Number(git('show', '-s', '--format=%ct', commit)));
  const tar = 'dodd-pack-github-1.2.3.tar.gz';
  const side = 'dodd-pack-github-1.2.3.dodd-release.json';
  const read = (p) => fs.readFileSync(path.join(out, p));
  const packed = read(tar);
  const json = read(side);
  const sums = read('SHA256SUMS');
  assert.deepEqual(fs.readdirSync(out).sort(), ['SHA256SUMS', side, tar]);
  const dry = path.join(root, 'dry');
  execFileSync(process.execPath, [fileURLToPath(new URL('build-pack-artifact.mjs', import.meta.url)), '--dry-run',
    '--dir', dir, '--repo', repo, '--tag', tag, '--commit', commit, '--out', dry, '--dist', dist]);
  for (const f of fs.readdirSync(out)) assert.deepEqual(read(f), fs.readFileSync(path.join(dry, f)));
  const verify = (changes = {}) => verifyPackAssets(out, { repo, tag, commit, ...changes });
  const verified = verify();
  assert.deepEqual(verified.pack.platforms, ['win32']);
  const fetched = await fetchRelease({ from: out, cacheDir: path.join(root, 'cache'), name: m.name, repo, tag,
    platform: null, arch: null, token: null, attest: () => { throw Error('offline only'); } });
  assert.deepEqual(fetched.manifest, m);
  const installed = path.join(root, 'installed');
  writeEntries(installed, verified.entries);
  const check = () => verifyTree(installed, m, { manifestSha256: hash(json) }).ok;
  assert(check());
  fs.writeFileSync(path.join(installed, 'extra'), '');
  assert(!check());
  fs.unlinkSync(path.join(installed, 'extra'));
  fs.writeFileSync(path.join(installed, 'dist/job.mjs'), 'edited');
  assert(!check());
  console.log('ok: annotated tag, dry run byte equality, offline fetch, extracted tree and host restrictions');

  for (const p of ['../bad', '/x', 'C:\\x', 'dist/x:ads.mjs', 'dist/CON.txt', 'dist/a./x.ts', 'dist/.git/a.ts',
    'dist/node_modules/a.ts', 'src/dodd.config.yaml', '.env', 'dodd-release.json', '.dodd-release-receipt.json', 'src/x.node', 'tmp/key.json']) {
    assert.throws(() => checkPackPaths([p]), /pack path/);
  }
  checkPackPaths(['.github/workflows/ci.yml', '.github/workflows/leak-scan.yml', '.github/workflows/pack-release.yml']);
  assert.throws(() => checkPackPaths(['.github/workflows/other.yml']), /unexpected pack path/);
  for (const p of ['dist/job.mjs', 'dist/JOB.mjs', 'dist/job.mjs/data.ts']) {
    assert.throws(() => checkPackPaths(['dist/job.mjs', p]), /collision/);
  }
  for (const value of [undefined, fresh([]), fresh([['job.mjs', 'old']]), fresh([['job.mjs', '#!/usr/bin/env node\n'], ['obsolete.mjs', '']])]) {
    await assert.rejects(build({ dist: value }), /stale committed dist/);
  }
  await assert.rejects(build(), /EEXIST/);
  await assert.rejects(build({ commit: '0'.repeat(40) }), /event commit/);
  await assert.rejects(build({ repo: 'Dodd-Zone/dodd-pack-widget' }), /origin/);
  await assert.rejects(build({ tag: 'v1.2.3/evil' }), /invalid pack/);
  await assert.rejects(build({ dryRun: true, tag: 'v1.2.4' }), /identity mismatch/);
  for (const change of [{ repo: 'other/dodd-pack-github' }, { commit: 'a'.repeat(40) }, { tag: 'v2.0.0' }]) {
    assert.throws(() => verify(change));
  }
  git('commit', '--allow-empty', '-qm', 'later');
  const later = git('rev-parse', 'HEAD');
  await assert.rejects(build({ commit: later }), /tag moved/);
  git('tag', '-f', tag);
  await assert.rejects(build({ commit: later }), /merge-base/);
  git('update-ref', 'refs/remotes/origin/main', later);
  git('add', '.env');
  git('commit', '-qm', 'unexpected file');
  await assert.rejects(build({ commit: git('rev-parse', 'HEAD'), dryRun: true }), /unexpected pack path/);
  git('update-index', '--add', '--cacheinfo', '120000,' + git('rev-parse', 'HEAD:package.json') + ',src/link.ts');
  git('commit', '-qm', 'symlink');
  await assert.rejects(build({ commit: git('rev-parse', 'HEAD'), dryRun: true }), /regular blobs/);
  console.log('ok: wrong source, moved and off-main tags, missing/stale/extra dist, unsafe names and links');

  const replace = (archive, manifest) => {
    fs.writeFileSync(path.join(out, tar), archive);
    fs.writeFileSync(path.join(out, side), manifest);
    fs.writeFileSync(path.join(out, 'SHA256SUMS'), hash(archive) + '  ' + tar + '\n' + hash(manifest) + '  ' + side + '\n');
  };
  fs.appendFileSync(path.join(out, 'SHA256SUMS'), sums);
  assert.throws(() => verify(), /SHA256SUMS/);
  fs.writeFileSync(path.join(out, 'SHA256SUMS'), sums);
  fs.appendFileSync(path.join(out, tar), 'tamper');
  assert.throws(() => verify(), /SHA256SUMS/);
  for (const change of [{ kind: 'core' }, { node: { version: '24', abi: '1' } }, { commit: later }, { repo: 'other/repo' }]) {
    replace(packed, JSON.stringify({ ...m, ...change }));
    assert.throws(() => verify(), /provenance/);
  }
  replace(packed, Buffer.concat([json, Buffer.from('\n')]));
  assert.throws(() => verify(), /entry mismatch/);
  const raw = gunzipSync(packed);
  const first = raw.subarray(0, 1024);
  for (const bad of [Buffer.concat([first, raw]), Buffer.concat([raw, first]), raw.subarray(1024)]) {
    replace(gzipSync(bad), json);
    assert.throws(() => verify(), /entry count|trailing/);
  }
  for (const [at, byte] of [[156, 50], [104, 54], [0, 47]]) {
    const bad = Buffer.from(raw);
    bad[at] = byte;
    bad.fill(32, 148, 156);
    bad.write(bad.subarray(0, 512).reduce((a, b) => a + b, 0).toString(8).padStart(6, '0') + '\0 ', 148);
    replace(gzipSync(bad), json);
    assert.throws(() => verify(), /entry mismatch|noncanonical/);
  }
  console.log('ok: recomputed checksums cannot hide a substituted manifest, duplicate, extra, missing, link, mode or path');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
