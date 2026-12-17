// The real prepare preview, with a local origin, a tiny CI replay and no GitHub access.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { installedIdentity } from '../../packages/core-lib/src/pack-gate.mjs';
import { releasePackEvidence } from './lib/release-packs.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'release-packs-'));
const ws = path.join(root, 'dodd');
const prodCore = path.join(root, 'dodd-core');
const dev = path.join(root, 'dev', 'dodd-core');
const pack = path.join(root, 'gateway');
const log = process.argv[1] === fileURLToPath(import.meta.url) ? console.log : () => {};
const env = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: path.join(root, 'empty'),
  GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.com', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.com',
  DODD_GH_BIN: path.join(root, 'stub.mjs'), LEAK_SCAN_DENYLIST: 'fixture-denied-term', GIT_ALLOW_PROTOCOL: 'file' };
for (const k of ['DODD_HOME', 'JARVIS_HOME', 'DODD_CORE', 'DODD_GH_ACCOUNTS', 'GH_TOKEN', 'GITHUB_TOKEN', 'LEAK_SCAN_DENYLIST_FILE']) delete env[k];
const git = (cwd, ...args) => execFileSync('git', args, { cwd, env, encoding: 'utf8', stdio: 'pipe' }).trim();
function put(dir, name, data) {
  const file = path.join(dir, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof data === 'string' ? data : JSON.stringify(data));
}
function commit(dir, version) {
  put(dir, 'package.json', { version });
  git(dir, 'add', '.');
  git(dir, 'commit', '-qm', 'fixture ' + version);
}
const manifest = (id, version, core) => ({ schema: 'dodd.pack/1', id, version, packApi: 1, host: { core }, contributions: [] });
try {
  put(root, 'stub.mjs', `
    import fs from 'node:fs';
    const args = process.argv.slice(2);
    if (args[0] === 'run') console.log('[{"name":"ci","status":"completed","conclusion":"success","event":"push"}]');
    else if (args.includes('--body-file')) {
      fs.copyFileSync(args[args.indexOf('--body-file') + 1], new URL('body.md', import.meta.url));
      console.log('fixture');
    } else console.log('[]');
  `);
  git(root, 'init', '-q', '-b', 'main', dev);
  put(dev, 'CHANGELOG.md', '# Changelog\n\n## Unreleased\n\n- New feature.\n');
  put(dev, 'changelog/unreleased.md', '## Upgrade steps\nNone.\n');
  put(dev, '.github/workflows/ci.yml', '      - run: node --version\n');
  commit(dev, '1.0.0');
  git(dev, 'switch', '-qc', 'stage');
  git(dev, 'remote', 'add', 'origin', '.');
  git(dev, 'remote', 'set-url', '--push', 'origin', 'disabled://fixture');
  git(root, 'clone', '-q', '-b', 'main', dev, prodCore);
  const ref = git(dev, 'rev-parse', 'HEAD');
  const options = { ws, prodCore, target: '1.1.0', ref };
  const inspect = async extra => {
    const row = await releasePackEvidence({ ...options, ...extra });
    log(row.result, row.detail);
    return row;
  };
  assert.match((await inspect()).detail, /absent .*workspace/);
  assert.match((await inspect({ prodCore: null })).detail, /absent .*prod plan skipped/);

  git(root, 'init', '-q', '-b', 'main', pack);
  const first = manifest('gateway', '1.0.0', '<1.1.0');
  put(pack, 'modules/access/module.yaml', '{}');
  put(pack, 'dodd.pack.yaml', first);
  commit(pack, '1.0.0');
  const old = git(pack, 'rev-parse', 'HEAD');
  put(ws, 'dodd.config.yaml', { moduleRoots: ['../gateway/modules', '../optional/modules'] });
  put(ws, '.dodd/machine.yaml', { packOverrides: { optional: { enabled: false } } });
  put(root, 'optional/modules/extra/module.yaml', '{}');
  put(root, 'optional/dodd.pack.yaml', manifest('optional', '1.0.0', '<1.1.0'));
  fs.mkdirSync(path.join(ws, 'content'));
  const gap = await inspect();
  assert.equal(gap.result, 'failed');
  assert.match(gap.detail, /missing compatible release.*installed 1.0.0, selected none.*host.core <1.1.0/);

  put(pack, 'dodd.pack.yaml', manifest('gateway', '1.2.0', '>=1.1.0 <2.0.0'));
  commit(pack, '1.2.0');
  git(pack, 'tag', 'v1.2.0');
  git(pack, 'update-ref', 'refs/dodd/release-check/main', 'HEAD');
  git(pack, 'switch', '-q', '--detach', old);
  // A higher tag off main cannot be chosen.
  put(pack, 'dodd.pack.yaml', manifest('gateway', '1.3.0', '>=1.1.0'));
  commit(pack, '1.3.0');
  git(pack, 'tag', 'v1.3.0');
  git(pack, 'switch', '-qC', 'main', old);
  const ready = await inspect();
  assert.equal(ready.result, 'ok', ready.detail);
  assert.doesNotMatch(ready.detail, /gateway|optional|pack 2|1\.3\.0/);
  // Only the gate sees this installed folder outside Git. Enabling it must block the same plan.
  put(ws, '.dodd/machine.yaml', {});
  const held = await inspect();
  assert.equal(held.result, 'failed');
  assert.match(held.detail, /pack 2: blocked .*pack-incompatible.*source installed/);
  put(ws, '.dodd/machine.yaml', { packOverrides: { optional: { enabled: false } } });
  const cli = fileURLToPath(new URL('release.mjs', import.meta.url));
  const output = execFileSync(process.execPath, [cli, '1.1.0', '--prepare', '--dry-run', '--dir', dev,
    '--candidate-ref', ref, '--repo', 'o/r', '--ws', ws], { cwd: dev, env, encoding: 'utf8', timeout: 30000 });
  assert.ok(output.includes(`core v1.1.0 at ${ref}: ready`), output);
  log(output.slice(output.indexOf('== Pack compatibility'), output.indexOf('== Dry run')).trim());
  assert.match(output, /gateway .*installed 1.0.0, selected 1.2.0, source local tag v1.2.0, host.core >=1.1.0 <2.0.0/);
  assert.equal(git(dev, 'tag', '-l'), '');
  assert.equal(git(dev, 'rev-parse', 'HEAD'), ref);
  assert.equal(git(dev, 'status', '--porcelain'), '');

  const lock = { schema: 'dodd.packs.lock/2', packs: { gateway: { version: first.version, origin: 'adopted',
    source: 'local', modules: ['access'], artifact: installedIdentity(pack, first) } } };
  put(ws, 'dodd.packs.lock.json', lock);
  const pinned = await inspect();
  assert.equal(pinned.result, 'failed');
  assert.match(pinned.detail, /blocked .*pack-incompatible.*selected 1.0.0, source adopted pin/);
  assert.equal(fs.readFileSync(path.join(ws, 'dodd.packs.lock.json'), 'utf8'), JSON.stringify(lock));
  assert.deepEqual(fs.readdirSync(path.join(ws, '.dodd')), ['machine.yaml']);
  assert.equal(git(pack, 'rev-parse', 'HEAD'), old);
  assert.equal(git(pack, 'status', '--porcelain'), '');
  assert.equal(fs.existsSync(path.join(pack, '.git', 'FETCH_HEAD')), false);

  // Resume an already published stage commit, discover the workspace, and capture
  // the outward body. A pack blocker informs review without stopping prepare.
  put(dev, 'package.json', { version: '1.1.0' });
  put(dev, 'CHANGELOG.md', '# Changelog\n\n## 1.1.0 (2026-01-01)\n\n- New feature.\n');
  git(dev, 'commit', '-qam', 'Release 1.1.0');
  const release = git(dev, 'rev-parse', 'HEAD');
  execFileSync(process.execPath, [cli, '1.1.0', '--prepare', '--no-smoke', '--dir', dev, '--repo', 'o/r'],
    { cwd: dev, env, timeout: 30000 });
  const body = fs.readFileSync(path.join(root, 'body.md'), 'utf8');
  assert.ok(body.includes(`| pack compatibility | FAILED | core v1.1.0 at ${release}: blocked`), body);
  assert.match(body, /source adopted pin, host.core <1.1.0/);
  assert.doesNotMatch(body, /gateway|optional/);
  log(body.split('\n').find(line => line.startsWith('| pack compatibility |')));
  put(ws, 'dodd.packs.lock.json', {});
  assert.match((await inspect()).detail, /blocked .*lock-invalid/);
  log('Release pack preflight passed');
} finally {
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 });
}
