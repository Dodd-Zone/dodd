// The real prepare preview, with a local origin, a tiny CI replay and no GitHub access.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { installedIdentity } from '../../packages/core-lib/src/pack-gate.mjs';
import { RECEIPT_FILE, assembleArtifact, sha256File } from './lib/release-artifact.mjs';
import { gitIn, installedFolder, prodBlockers } from './lib/release-flow.mjs';
import { releasePackEvidence } from './lib/release-packs.mjs';
import { releaseTagState, repoState, upgradeProblems } from './lib/releases.mjs';
import { INSTALL_RECEIPT_SCHEMA, writeState } from './lib/versions.mjs';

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
  assert.match(body, /\| prod upgrade plan \(read-only\) \| ok \|.*single checkout, on main/);
  assert.doesNotMatch(body, /NOT CHECKED|Not everything was checked/);

  // ---------- downloaded releases: no .git. Every case runs; the failures are reported together.
  const failures = [];
  const check = async (name, run) => {
    try {
      await run();
      log(`ok   ${name}`);
    } catch (error) {
      failures.push(name);
      log(`FAIL ${name}: ${error.message.split('\n').slice(0, 6).join(' | ')}`);
    }
  };
  /** Turn the files in `dir` into an installed release: a manifest and the install receipt. */
  const download = async (dir, release) => {
    fs.rmSync(path.join(dir, '.git'), { recursive: true, force: true });
    const built = await assembleArtifact({ root: dir, outDir: path.join(root, 'artifacts', release.name),
      release: { repo: 'o/r', sourceDateEpoch: 0, platform: null, arch: null, node: null, ...release } });
    put(dir, RECEIPT_FILE, { schema: INSTALL_RECEIPT_SCHEMA, manifestSha256: sha256File(built.manifestFile), repaired: {} });
  };
  /** Run `body` with `file` changed (null: moved away), then put it back. */
  const changed = async (file, data, body) => {
    const before = fs.readFileSync(file);
    if (data === null) fs.rmSync(file);
    else fs.writeFileSync(file, data);
    try {
      await body();
    } finally {
      fs.writeFileSync(file, before);
    }
  };
  const rowIs = (row, result, detail) => {
    assert.equal(row.result, result, row.detail);
    assert.match(row.detail, detail);
  };

  git(dev, 'tag', 'v1.0.0', 'main');
  fs.rmSync(path.join(ws, 'dodd.packs.lock.json'));
  const packDir = path.join(root, 'downloaded-pack');
  put(packDir, 'package.json', { version: '1.2.0' });
  put(packDir, 'modules/access/module.yaml', '{}');
  put(packDir, 'dodd.pack.yaml', manifest('gateway', '1.2.0', '>=1.1.0 <2.0.0'));
  await download(packDir, { kind: 'pack', name: 'gateway', version: '1.2.0', commit: old });
  put(ws, 'dodd.config.yaml', { moduleRoots: ['../downloaded-pack/modules'] });

  // Core folders that are no checkout and no release, while the prod path is still a plain folder.
  const plain = path.join(root, 'plain-core');
  put(plain, 'package.json', { version: '1.0.0' });
  await check('a core folder without .git or manifest is named as not checked', async () =>
    rowIs(await inspect({ prodCore: plain }), 'unchecked', /not checked \(core: it has no \.git and no release manifest\)/));
  const broken = path.join(root, 'broken-core');
  put(broken, 'package.json', { version: '1.0.0' });
  fs.mkdirSync(path.join(broken, '.git'));
  await check('a core with a damaged .git is named as not checked', async () =>
    rowIs(await inspect({ prodCore: broken }), 'unchecked', /core: git cannot read its \.git/));

  // The prod path becomes what an install has: a link to a downloaded release in the versions layout.
  const versions = path.join(root, 'versions');
  const folder = path.join(versions, 'dodd-core@1.0.0');
  git(root, 'clone', '-q', '-b', 'main', dev, folder);
  await download(folder, { kind: 'core', name: 'dodd-core', version: '1.0.0', commit: git(dev, 'rev-parse', 'main'),
    platform: process.platform, arch: process.arch, node: { version: process.versions.node, abi: process.versions.modules } });
  fs.rmSync(prodCore, { recursive: true, force: true });
  writeState(versions, { repos: { 'dodd-core': { link: prodCore, store: path.join(versions, 'dodd-core.git'), current: '1.0.0', previous: null } } });
  fs.symlinkSync(folder, prodCore, 'junction');

  await check('a linked downloaded core and a downloaded pack are checked', async () => {
    const row = await inspect();
    rowIs(row, 'ok', /ready .*\n.*ready, installed 1\.2\.0, selected 1\.2\.0, source downloaded release/);
  });
  const packFile = path.join(packDir, 'modules/access/module.yaml');
  await check('a changed downloaded pack is blocked', () => changed(packFile, 'changed: true', async () =>
    rowIs(await inspect(), 'failed', /blocked \(differs from its downloaded release\)/)));
  await check('a downloaded pack without its receipt is named as not checked', () => changed(path.join(packDir, RECEIPT_FILE), null, async () => {
    const row = await inspect();
    rowIs(row, 'unchecked', /pack 1: not checked \(an unfinished download/);
    assert.equal(row.unchecked, true);
  }));
  await check('a pack with a damaged .git is named as not checked', async () => {
    fs.mkdirSync(path.join(packDir, '.git'));
    try {
      rowIs(await inspect(), 'unchecked', /pack 1: not checked \(git cannot read its \.git\)/);
    } finally {
      fs.rmdirSync(path.join(packDir, '.git'));
    }
  });
  await check('a module root that is gone is named as not checked', async () => {
    put(ws, 'dodd.config.yaml', { moduleRoots: ['../nowhere/modules'] });
    try {
      rowIs(await inspect(), 'unchecked', /not checked \(packs: invalid or missing module root\)/);
    } finally {
      put(ws, 'dodd.config.yaml', { moduleRoots: ['../downloaded-pack/modules'] });
    }
  });

  // The release itself, up to the PR body (a stub gh; the push URL of origin is disabled).
  const prepare = () => {
    fs.rmSync(path.join(root, 'body.md'), { force: true });
    const out = execFileSync(process.execPath, [cli, '1.1.0', '--prepare', '--no-smoke', '--dir', dev, '--repo', 'o/r'],
      { cwd: dev, env, encoding: 'utf8', timeout: 60000 });
    const text = fs.readFileSync(path.join(root, 'body.md'), 'utf8');
    const row = name => text.split('\n').find(line => line.startsWith(`| ${name}`)) ?? '';
    return { out, text, prod: row('prod upgrade plan'), packs: row('pack compatibility') };
  };
  await check('prepare checks a downloaded prod core', () => {
    const r = prepare();
    assert.match(r.prod, /\| ok \|.*versions layout, downloaded release 1\.0\.0.*blockers: none/);
    assert.match(r.packs, /\| ok \|/);
    assert.doesNotMatch(r.text, /Not everything was checked/);
  });
  await check('prepare blocks a downloaded prod core with a changed file', () => changed(path.join(folder, 'CHANGELOG.md'), 'edited', () => {
    assert.match(prepare().prod, /\| FAILED \|.*1 difference\(s\) from its downloaded release/);
  }));
  await check('prepare shows a damaged prod core at the top of the PR and in its output', () => changed(path.join(folder, RECEIPT_FILE), '{}', () => {
    const r = prepare();
    assert.match(r.prod, /\| NOT CHECKED \|.*its install receipt cannot be read/);
    assert.match(r.packs, /\| NOT CHECKED \|.*core: its install receipt cannot be read/);
    assert.match(r.text, /\*\*Not everything was checked: prod upgrade plan \(read-only\), pack compatibility\.\*\*/);
    assert.match(r.out, /NOT everything was checked: prod upgrade plan/);
  }));
  await check('a prod link that leads nowhere is named as not checked', () => {
    const away = `${folder}.away`;
    fs.renameSync(folder, away);
    try {
      const r = prepare();
      assert.match(r.prod, /\| NOT CHECKED \|.*a link that leads nowhere/);
      assert.match(r.packs, /\| NOT CHECKED \|.*a link that leads nowhere/);
    } finally {
      fs.renameSync(away, folder);
    }
  });
  // ---------- a git checkout whose index git cannot read
  /** A git checkout of its own with `files`, under `dir`. */
  const checkout = (dir, files) => {
    for (const [name, data] of Object.entries(files)) put(dir, name, data);
    git(dir, 'init', '-q', '-b', 'main');
    git(dir, 'add', '.');
    git(dir, 'commit', '-qm', 'fixture');
  };
  const packFiles = (id, version, range) => ({ 'package.json': { version }, 'modules/access/module.yaml': '{}',
    'dodd.pack.yaml': manifest(id, version, range) });
  const use = (...names) => put(ws, 'dodd.config.yaml', { moduleRoots: names.map(n => `../${n}/modules`) });
  const notRoot = process.platform !== 'win32' && process.getuid() !== 0;
  const cutCore = path.join(root, 'cut-core');
  git(root, 'clone', '-q', '-b', 'main', dev, cutCore);
  fs.truncateSync(path.join(cutCore, '.git', 'index'), 10);
  const plan = dir => prodBlockers(dir, { release: gitIn(dev), releaseCommit: release, prodVersion: '1.0.0' });
  await check('A2: a core whose git index is cut is not checked, in both checks', async () => {
    assert.match(plan(cutCore).notChecked ?? `blockers: ${plan(cutCore).blockers}`, /git cannot read its \.git/);
    rowIs(await inspect({ prodCore: cutCore }), 'unchecked', /core: git cannot read its \.git/);
  });
  if (notRoot) {
    await check('A2: a core whose git index is forbidden is not checked', async () => {
      const forbidden = path.join(root, 'forbidden-core');
      git(root, 'clone', '-q', '-b', 'main', dev, forbidden);
      fs.chmodSync(path.join(forbidden, '.git', 'index'), 0);
      try {
        assert.match(plan(forbidden).notChecked ?? '', /git cannot read its \.git/);
      } finally {
        fs.chmodSync(path.join(forbidden, '.git', 'index'), 0o644);
      }
    });
  }
  await check('A2: a git pack whose index is cut is not checked', async () => {
    checkout(path.join(root, 'cut-pack'), packFiles('cut', '1.0.0', '>=1.0.0'));
    fs.truncateSync(path.join(root, 'cut-pack', '.git', 'index'), 10);
    use('cut-pack');
    rowIs(await inspect(), 'unchecked', /pack 1: not checked \(git cannot read its \.git\)/);
  });
  await check('the updater does not read a failed git status as no changes', () => {
    const state = repoState(cutCore);
    assert.match(upgradeProblems(state, '1.0.0').join(), /cut-core has uncommitted changes is not known: git status failed/);
  });
  await check('a git pack with a newer release and a cut index is not checked', async () => {
    const dir = path.join(root, 'behind-pack');
    checkout(dir, packFiles('behind', '1.0.0', '>=1.0.0'));
    git(dir, 'tag', 'v1.0.0');
    put(dir, 'dodd.pack.yaml', manifest('behind', '1.1.0', '>=1.0.0'));
    commit(dir, '1.1.0');
    git(dir, 'tag', 'v1.1.0');
    git(dir, 'checkout', '-q', '--detach', 'v1.0.0');
    fs.truncateSync(path.join(dir, '.git', 'index'), 10);
    use('behind-pack');
    rowIs(await inspect(), 'failed', /not checked: git cannot read its \.git\), installed 1\.0\.0, selected 1\.1\.0/);
  });
  await check('a pack with a newer release and an empty module folder is listed once', async () => {
    const dir = path.join(root, 'hollow-behind');
    checkout(dir, packFiles('hollow-behind', '1.0.0', '>=1.0.0'));
    git(dir, 'tag', 'v1.0.0');
    put(dir, 'dodd.pack.yaml', manifest('hollow-behind', '1.1.0', '>=1.0.0'));
    commit(dir, '1.1.0');
    git(dir, 'tag', 'v1.1.0');
    git(dir, 'checkout', '-q', '--detach', 'v1.0.0');
    fs.rmSync(path.join(dir, 'modules', 'access'), { recursive: true });
    use('hollow-behind');
    const { detail } = await inspect();
    assert.match(detail, /pack 1:/);
    assert.doesNotMatch(detail, /pack 2:/);
  });
  await check('a pack that has only a naming file and is turned off by its id is left out', async () => {
    const dir = path.join(root, 'named-folder');
    put(dir, 'dodd.pack.yaml', { id: 'named-off', label: 'Named' });
    fs.mkdirSync(path.join(dir, 'modules'), { recursive: true });
    put(ws, '.dodd/machine.yaml', { packOverrides: { optional: { enabled: false }, 'named-off': { enabled: false } } });
    use('named-folder');
    try {
      assert.doesNotMatch((await inspect()).detail, /no module/);
    } finally {
      put(ws, '.dodd/machine.yaml', { packOverrides: { optional: { enabled: false } } });
    }
  });

  // ---------- A1: a module folder that gives no module
  /** A downloaded pack in <root>/<name>. */
  const downloaded = async (name, { version = '1.0.0', packageVersion = version, range = '>=1.0.0' } = {}) => {
    const dir = path.join(root, name);
    for (const [file, data] of Object.entries(packFiles(name, version, range))) put(dir, file, data);
    put(dir, 'package.json', { version: packageVersion });
    await download(dir, { kind: 'pack', name, version, commit: old });
    return dir;
  };
  await downloaded('healthy');
  const hollow = await downloaded('hollow');
  const modules = path.join(hollow, 'modules');
  const shapes = {
    empty: () => fs.mkdirSync(modules),
    'a plain file': () => fs.writeFileSync(modules, 'not a folder'),
    ...(notRoot ? { forbidden: () => fs.mkdirSync(modules, { mode: 0 }) } : {}),
  };
  for (const [shape, make] of Object.entries(shapes)) {
    for (const beside of [false, true]) {
      await check(`A1: a module folder that is ${shape} is named${beside ? ', also beside a healthy pack' : ''}`, async () => {
        fs.rmSync(modules, { recursive: true, force: true });
        make();
        try {
          use(...(beside ? ['healthy', 'hollow'] : ['hollow']));
          const row = await inspect();
          rowIs(row, 'unchecked', new RegExp(`pack ${beside ? 2 : 1}: not checked \\(its module folder`));
          if (beside) assert.match(row.detail, /pack 1: ready/);
          assert.equal(row.unchecked, true);
        } finally {
          if (shape === 'forbidden') fs.chmodSync(modules, 0o755);
        }
      });
    }
  }
  fs.rmSync(modules, { recursive: true, force: true });
  fs.mkdirSync(modules);
  put(ws, '.dodd/machine.yaml', { packOverrides: { hollow: { enabled: false } } });
  await check('A1: a pack that is turned off stays left out', async () => {
    use('healthy', 'hollow');
    const row = await inspect();
    rowIs(row, 'ok', /pack 1: ready/);
    assert.doesNotMatch(row.detail, /pack 2/);
  });
  put(ws, '.dodd/machine.yaml', {});

  // ---------- the review's leftovers
  await check('a pack folder without .git, manifest and receipt is not checked', async () => {
    for (const [file, data] of Object.entries(packFiles('plain', '1.0.0', '>=1.0.0'))) put(path.join(root, 'plain-pack'), file, data);
    use('plain-pack');
    rowIs(await inspect(), 'unchecked', /not checked \(it has no \.git and no release manifest\)/);
  });
  await check('a pack in a folder of a checkout is judged as before', async () => {
    const files = Object.fromEntries(Object.entries(packFiles('nested', '1.0.0', '>=1.0.0')).map(([f, d]) => [`nested/${f}`, d]));
    checkout(path.join(root, 'mono'), files);
    use('mono/nested');
    // A file with another time than the index has: a plain `git status` writes the index anew.
    fs.utimesSync(path.join(root, 'mono', 'nested', 'package.json'), new Date(2001, 0, 1), new Date(2001, 0, 1));
    const index = () => fs.readFileSync(path.join(root, 'mono', '.git', 'index'));
    const before = index();
    rowIs(await inspect(), 'ok', /pack 1: ready/);
    assert.ok(index().equals(before), 'the check wrote the index of the pack');
  });
  await check('a pack that is a checkout of its own keeps its index as it was', async () => {
    const dir = path.join(root, 'own-git');
    checkout(dir, packFiles('own-git', '1.0.0', '>=1.0.0'));
    use('own-git');
    fs.utimesSync(path.join(dir, 'package.json'), new Date(2001, 0, 1), new Date(2001, 0, 1));
    const before = fs.readFileSync(path.join(dir, '.git', 'index'));
    rowIs(await inspect(), 'ok', /pack 1: ready/);
    assert.ok(fs.readFileSync(path.join(dir, '.git', 'index')).equals(before), 'the check wrote the index of the pack');
  });
  await check('tags that git cannot list are not tags that are off main', () => {
    const dir = path.join(root, 'unlisted');
    checkout(dir, packFiles('unlisted', '1.0.0', '>=1.0.0'));
    git(dir, 'tag', 'v1.0.0');
    assert.equal(releaseTagState(dir).unread, undefined);
    // A sort key that git does not know: `git tag` fails, and no other command does.
    Object.assign(process.env, { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'tag.sort', GIT_CONFIG_VALUE_0: 'nonsense' });
    try {
      assert.equal(releaseTagState(dir).unread, true);
      assert.equal(repoState(dir).tagsUnread, true);
    } finally {
      for (const name of ['GIT_CONFIG_COUNT', 'GIT_CONFIG_KEY_0', 'GIT_CONFIG_VALUE_0']) delete process.env[name];
    }
  });
  await check('a repository whose refs cannot be listed is not one without tags', () => {
    const dir = path.join(root, 'bad-refs');
    checkout(dir, packFiles('bad-refs', '1.0.0', '>=1.0.0'));
    git(dir, 'tag', 'v1.0.0');
    fs.writeFileSync(path.join(dir, '.git', 'packed-refs'), 'not a ref line\n');
    assert.equal(releaseTagState(dir).unread, true);
    assert.equal(repoState(dir).tagsUnread, true);
  });
  await check('a receipt without its manifest digest is not accepted', async () => {
    use('healthy');
    await changed(path.join(root, 'healthy', RECEIPT_FILE), JSON.stringify({ schema: INSTALL_RECEIPT_SCHEMA, repaired: {} }), async () =>
      rowIs(await inspect(), 'unchecked', /its install receipt has no manifest digest/));
  });
  await check('a pack whose manifest and package.json name different versions is blocked', async () => {
    await downloaded('skewed', { version: '1.3.0', packageVersion: '1.2.0' });
    use('skewed');
    rowIs(await inspect(), 'failed', /blocked \(its manifest and package\.json name different versions\)/);
  });
  await check('log files and __pycache__ a job wrote are no change', async () => {
    use('healthy');
    const log = path.join(root, 'healthy', 'modules', 'access', 'run.log');
    const cache = path.join(root, 'healthy', 'modules', 'access', '__pycache__');
    put(path.dirname(log), 'run.log', 'ran');
    put(cache, 'job.pyc', 'cached');
    try {
      rowIs(await inspect(), 'ok', /pack 1: ready/);
    } finally {
      fs.rmSync(log);
      fs.rmSync(cache, { recursive: true });
    }
  });
  await check('a blocked pack without its receipt names both', async () => {
    const dir = await downloaded('both', { range: '<1.1.0' });
    fs.rmSync(path.join(dir, RECEIPT_FILE));
    use('both');
    rowIs(await inspect(), 'failed', /blocked \([a-z-]+; not checked: an unfinished download/);
  });
  use('healthy');
  await check('the dry run ends with the note on what was not checked', () => changed(path.join(folder, RECEIPT_FILE), '{}', () => {
    const out = execFileSync(process.execPath, [cli, '1.1.0', '--prepare', '--dry-run', '--dir', dev, '--repo', 'o/r'],
      { cwd: dev, env, encoding: 'utf8', timeout: 60000 });
    assert.match(out, /NOT everything was checked: pack compatibility/);
  }));
  await check('a link into a folder that may not be read is not called a dead link, and a status leaves the index alone', () => {
    const shut = path.join(root, 'shut');
    fs.mkdirSync(path.join(shut, 'target'), { recursive: true });
    const link = path.join(root, 'link-into-shut');
    fs.symlinkSync(path.join(shut, 'target'), link, process.platform === 'win32' ? 'junction' : 'dir');
    const canShut = process.platform !== 'win32' && process.getuid() !== 0;
    if (canShut) fs.chmodSync(shut, 0o000);
    try {
      if (canShut) assert.match(installedFolder(link).why, /may not be read \(EACCES\)/);
    } finally {
      if (canShut) fs.chmodSync(shut, 0o700);
    }
    const repo = path.join(root, 'status-repo');
    fs.mkdirSync(repo);
    const git = (...a) => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { stdio: 'pipe' });
    git('init', '-q');
    fs.writeFileSync(path.join(repo, 'a'), 'a');
    git('add', '-A');
    git('commit', '-q', '-m', 'init');
    // A new time on a file makes a plain status refresh the index.
    fs.utimesSync(path.join(repo, 'a'), new Date(0), new Date(0));
    const before = fs.readFileSync(path.join(repo, '.git', 'index'));
    assert.equal(installedFolder(repo).kind, 'git');
    assert.ok(fs.readFileSync(path.join(repo, '.git', 'index')).equals(before), 'git status wrote the index');
  });
  fs.unlinkSync(prodCore);
  assert.deepEqual(failures, [], 'downloaded release cases');
  log('Release pack preflight passed');
} finally {
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 });
}
