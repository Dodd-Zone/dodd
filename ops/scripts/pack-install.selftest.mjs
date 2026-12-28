#!/usr/bin/env node
// Self-test for the install move (v0.52 E+F contract 3.2; F7): `dodd packs add` and `dodd packs install`
// through lib/pack-install.mjs on a disposable versions layout. I1 the store's line-ending keys give the
// tag's bytes under a global core.autocrlf=true; I2 `add` refuses a checkout whose covered bytes differ
// from its tag; I3 `install` refuses a release that drops a module; I4 a failure after the rename puts
// the folder back. Local bare repositories stand in for GitHub through insteadOf: no network.
//
//   node ops/scripts/pack-install.selftest.mjs

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { git, installRelease, makeOrigin, release } from './fixtures/pack-release-fixture.mjs';
import { applyMove, discardPlan, planAdd, planInstall } from './lib/pack-install.mjs';
import { flipLink, readState, samePath, writeState } from './lib/versions.mjs';
import { fetchTags, repoState } from './lib/releases.mjs';
import { pendingTransaction } from './lib/update-transaction.mjs';
import { yamlLib } from './lib/migrations.mjs';
import { freePort } from './lib/free-port.mjs';
import { needsPackages } from './lib/pnpm.mjs';
import { spawnSync } from 'node:child_process';
import { packMoveSteps, packMoves } from './lib/pack-moves.mjs';
import http from 'node:http';
import { dashboardBlocks, main as packsMain } from './packs.mjs';
import { registerDashboardOwner } from './lib/dashboard-ownership.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CORE = path.resolve(HERE, '..', '..');
const FIXTURE = path.join(HERE, 'fixtures', 'two-module-pack');
let passed = 0;
let failed = 0;
const check = (name, cond, detail = '') => {
  if (cond) passed += 1;
  else failed += 1;
  console.log(`${cond ? 'OK  ' : 'FAIL'} ${name}${!cond && detail ? `  (${String(detail).slice(0, 800)})` : ''}`);
};
const TMP = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'dodd-pack-install-')));
const put = (dir, f, t) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), t); };
const outward = [];

try {
  // GitHub URLs of the trusted owner resolve to local bare repositories; every checkout would get CRLF.
  const gitconfig = path.join(TMP, 'gitconfig');
  const url = (repo) => `https://github.com/dodd-zone/${repo}.git`;
  const fwd = (p) => p.split(path.sep).join('/');
  const origins = {};
  for (const [repo, id] of [['dodd-pack-fx', 'fx-two'], ['dodd-pack-fy', 'fy-two']]) {
    origins[repo] = makeOrigin(TMP, repo, FIXTURE, { edit: (src) => {
      put(src, 'dodd.pack.yaml', fs.readFileSync(path.join(FIXTURE, 'dodd.pack.yaml'), 'utf8').replace('id: fx-two', `id: ${id}`));
      put(src, '.gitignore', 'node_modules/\n*.local\n');
      put(src, 'notes.txt', 'line one\nline two\n');
    } });
  }
  fs.writeFileSync(gitconfig, [
    '[user]', '\tname = fixture', '\temail = fixture@example.com',
    '[core]', '\tautocrlf = true',
    // The second spelling is the one TRUSTED_SOURCES builds.
    ...Object.entries(origins).flatMap(([repo, o]) => [`[url "${fwd(o.bare)}"]`, `\tinsteadOf = ${url(repo)}`, `\tinsteadOf = https://github.com/Dodd-Zone/${repo}.git`]),
  ].join('\n') + '\n');
  process.env.GIT_CONFIG_GLOBAL = gitconfig;

  // A versions layout around a stand-in core 0.52.0.
  const org = path.join(TMP, 'org');
  const V = path.join(org, 'versions');
  const core = path.join(V, 'dodd-core@0.52.0');
  put(core, 'package.json', JSON.stringify({ name: 'dodd-core', version: '0.52.0' }));
  fs.mkdirSync(path.join(core, 'modules'));
  put(core, 'packages/job-config/package.json', '{}');
  const deps = path.join(core, 'packages', 'job-config', 'node_modules');
  flipLink(deps, path.join(CORE, 'packages', 'job-config', 'node_modules'));
  outward.push(deps);
  writeState(V, { repos: { 'dodd-core': { link: path.join(org, 'dodd-core'), store: path.join(V, 'dodd-core.git'), current: '0.52.0', previous: null } } });
  flipLink(path.join(org, 'dodd-core'), core);
  const ws = path.join(org, 'dodd');
  put(ws, 'content/.keep', '');
  put(ws, 'dodd.config.yaml', 'moduleRoots:\n  - ../packages/dodd-pack-fx/modules\n  - ../packages/dodd-pack-fy/modules\n');
  const catalog = { packs: { 'fx-two': { source: 'dodd-zone', repo: 'dodd-pack-fx', modules: ['fx-alpha', 'fx-beta'] } } };
  const opts = { ws, coreRoot: core, coreVersion: '0.52.0' };
  const isLink = (p) => { try { return fs.lstatSync(p).isSymbolicLink(); } catch { return false; } };

  // ---------- add (case B) ----------
  const fy = installRelease(origins['dodd-pack-fy'].bare, path.join(org, 'packages', 'dodd-pack-fy'), { url: url('dodd-pack-fy') });
  const ignored = path.join(fy, 'modules', 'fx-alpha', 'jobs', 'alpha-digest', 'extra.local');
  fs.writeFileSync(ignored, 'a local edit Git ignores\n');
  // I2: a local edit Git ignores. The release check (1.3 step 6) refuses it before anything is made; the
  // identity comparison in applyMove is the second guard for covered bytes the check cannot see.
  const i2 = planAdd({ coreRoot: core, dir: fy });
  check('I2: add refuses a checkout with local changes (an ignored extra file); nothing moved',
    !i2.ok && i2.code === 'tree-dirty' && /extra\.local/.test(i2.message) && !isLink(fy) && fs.existsSync(path.join(fy, '.git')) && !readState(V).repos['dodd-pack-fy'], JSON.stringify(i2));
  fs.rmSync(ignored);
  const addPlan = planAdd({ coreRoot: core, dir: fy });
  check('add plans a clean checkout at its release tag', addPlan.ok && addPlan.version === '1.0.0' && addPlan.id === 'fy-two', JSON.stringify(addPlan));
  // A git status that fails is not a clean checkout.
  const index = path.join(fy, '.git', 'index');
  const kept = fs.readFileSync(index);
  fs.writeFileSync(index, 'not an index');
  const unread = planAdd({ coreRoot: core, dir: fy });
  check('add refuses a checkout whose git status fails, with the reason', !unread.ok && unread.code === 'tree-unknown' && /not known: git status failed \(.+\)/.test(unread.message), JSON.stringify(unread));
  fs.writeFileSync(index, kept);
  // The second guard: a covered file edited after the plan (Git sees it, but the plan was made before).
  const covered = path.join(fy, 'modules', 'fx-alpha', 'jobs', 'alpha-digest', 'run.mjs');
  const original = fs.readFileSync(covered);
  fs.appendFileSync(covered, '// a local edit\n');
  const edited = await applyMove(addPlan, opts);
  check('I2: add refuses when the checkout\'s covered bytes differ from the release folder (identity check); nothing moved',
    !edited.ok && edited.code === 'local-changes' && !isLink(fy) && !readState(V).repos['dodd-pack-fy'], JSON.stringify(edited));
  fs.writeFileSync(covered, original);
  const added = await applyMove(addPlan, opts);
  check('add registers the checkout at the same version: a link to its release folder, the old checkout kept as -legacy',
    added.ok && isLink(fy) && samePath(fy, path.join(V, 'dodd-pack-fy@1.0.0')) && fs.existsSync(path.join(V, 'dodd-pack-fy@1.0.0-legacy', '.git')) &&
    readState(V).repos['dodd-pack-fy']?.current === '1.0.0' && readState(V).repos['dodd-core']?.current === '0.52.0', JSON.stringify(added));
  check('add refuses a pack already in the layout', planAdd({ coreRoot: core, dir: fy }).code === 'already-in-layout');

  // ---------- install (case C) ----------
  // A pack for another system is refused before anything is installed; one that also names this system is planned.
  const elsewhere = process.platform === 'win32' ? 'linux' : 'win32';
  const forPlatforms = (version, list) => (src) => {
    put(src, 'dodd.pack.yaml', fs.readFileSync(path.join(FIXTURE, 'dodd.pack.yaml'), 'utf8').replace('id: fx-two', 'id: fw-two').replace('version: 1.0.0', `version: ${version}\nplatforms: [${list.join(', ')}]`));
    put(src, 'package.json', JSON.stringify({ name: 'fw-two', version, private: true }));
  };
  const fw = makeOrigin(TMP, 'dodd-pack-fw', FIXTURE, { edit: forPlatforms('1.0.0', [elsewhere]) });
  fs.appendFileSync(gitconfig, `[url "${fwd(fw.bare)}"]\n\tinsteadOf = ${url('dodd-pack-fw')}\n`);
  const planFw = () => planInstall({ ...opts, id: 'fw-two', url: url('dodd-pack-fw'), catalog: { packs: { 'fw-two': { source: 'dodd-zone', repo: 'dodd-pack-fw', modules: [] } } } });
  const otherSystem = planFw();
  check('install refuses a pack that does not run on this system, by name, and leaves no store',
    otherSystem.code === 'platform-unsupported' && otherSystem.message === `the pack 'fw-two' runs only on ${elsewhere === 'win32' ? 'Windows' : 'Linux'}, not on this system; nothing was installed` && !fs.existsSync(path.join(V, 'dodd-pack-fw.git')), JSON.stringify(otherSystem));
  if (process.platform !== 'win32') { // a `git` first on the PATH that can't list refs; Windows starts no script by this name
    const wrong = path.join(TMP, 'wrong-git');
    put(wrong, 'git', `#!/bin/sh\n[ "$1" = for-each-ref ] && exit 128\nPATH='${process.env.PATH}' exec git "$@"\n`);
    fs.chmodSync(path.join(wrong, 'git'), 0o755);
    const PATH = process.env.PATH;
    process.env.PATH = `${wrong}${path.delimiter}${PATH}`;
    let unlisted;
    try { unlisted = planFw(); } finally { process.env.PATH = PATH; }
    check('install says that the releases could not be listed, not that none fits, and leaves no store', unlisted.code === 'tags-unread' && /git could not list the releases of dodd-pack-fw/.test(unlisted.message) && !fs.existsSync(path.join(V, 'dodd-pack-fw.git')), JSON.stringify(unlisted));
  }
  release(fw.src, '1.1.0', forPlatforms('1.1.0', [elsewhere, process.platform]));
  const thisSystem = planFw();
  check('install plans a pack whose platforms name this system', thisSystem.ok && thisSystem.version === '1.1.0', JSON.stringify(thisSystem));
  discardPlan(thisSystem);
  // An old non-Git copy with both modules, version 0.9.0.
  const fx = path.join(org, 'packages', 'dodd-pack-fx');
  fs.cpSync(FIXTURE, fx, { recursive: true });
  put(fx, 'package.json', JSON.stringify({ name: 'fx-two', version: '0.9.0' }));
  fs.rmSync(path.join(fx, 'dodd.pack.yaml'));
  // I3: the first release lacks fx-beta.
  const fxSrc = origins['dodd-pack-fx'].src;
  release(fxSrc, '1.1.0', (src) => {
    fs.rmSync(path.join(src, 'modules', 'fx-beta'), { recursive: true });
    put(src, 'dodd.pack.yaml', fs.readFileSync(path.join(src, 'dodd.pack.yaml'), 'utf8').replace('version: 1.0.0', 'version: 1.1.0').replace(/\n {2}- \{ id: beta.*\}/g, ''));
    put(src, 'package.json', JSON.stringify({ name: 'fx-two', version: '1.1.0', private: true }));
  });
  const p3 = planInstall({ ...opts, id: 'fx-two', url: url('dodd-pack-fx'), catalog });
  check('install picks the highest release whose range holds the running core', p3.ok && p3.version === '1.1.0' && p3.oldVersion === '0.9.0', JSON.stringify(p3));
  const i3 = await applyMove(p3, opts);
  check('I3: a release that drops a module the installed folder has is refused (modules-missing); nothing replaced',
    !i3.ok && i3.code === 'modules-missing' && /fx-beta/.test(i3.message) && !isLink(fx) && fs.existsSync(path.join(fx, 'modules', 'fx-beta')) && !readState(V).repos['dodd-pack-fx'], JSON.stringify(i3));
  release(fxSrc, '1.2.0', (src) => {
    fs.cpSync(path.join(FIXTURE, 'modules', 'fx-beta'), path.join(src, 'modules', 'fx-beta'), { recursive: true });
    put(src, 'dodd.pack.yaml', fs.readFileSync(path.join(FIXTURE, 'dodd.pack.yaml'), 'utf8').replace('version: 1.0.0', 'version: 1.2.0'));
    put(src, 'package.json', JSON.stringify({ name: 'fx-two', version: '1.2.0', private: true }));
  });
  const p4 = planInstall({ ...opts, id: 'fx-two', url: url('dodd-pack-fx'), catalog });
  const i4 = await applyMove(p4, { ...opts, fault: (point) => { if (point === 'after:rename') throw Object.assign(new Error('fixture crash after the rename'), { code: 'fixture-fault' }); } });
  check('I4: a failure after the rename puts the folder back at its path; no link, no state entry, journal rolled-back',
    p4.ok && p4.version === '1.2.0' && !i4.ok && /rolled back \(rolled-back\)/.test(i4.message) && !isLink(fx) && fs.existsSync(path.join(fx, 'modules', 'fx-beta')) &&
    !fs.existsSync(path.join(V, 'dodd-pack-fx@0.9.0-legacy')) && !readState(V).repos['dodd-pack-fx'] && !pendingTransaction(ws), JSON.stringify(i4));
  // versions/.install.lock held by a live process (the bootstrap CLI's dodd setup): the move refuses and moves nothing.
  const installLock = path.join(V, '.install.lock');
  fs.writeFileSync(installLock, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString(), by: 'dodd-cli' }));
  const held = await applyMove(planInstall({ ...opts, id: 'fx-two', url: url('dodd-pack-fx'), catalog }), opts);
  check('install refuses while dodd setup holds versions/.install.lock; nothing moved, no transaction begun',
    !held.ok && held.code === 'busy' && !isLink(fx) && !readState(V).repos['dodd-pack-fx'] && !pendingTransaction(ws), JSON.stringify(held));
  fs.rmSync(installLock);
  const ok = await applyMove(planInstall({ ...opts, id: 'fx-two', url: url('dodd-pack-fx'), catalog }), opts);
  const release12 = path.join(V, 'dodd-pack-fx@1.2.0');
  check('install replaces the non-Git copy with the release behind a link; the copy is kept as -legacy',
    ok.ok && isLink(fx) && samePath(fx, release12) && fs.existsSync(path.join(V, 'dodd-pack-fx@0.9.0-legacy', 'modules', 'fx-beta')) && readState(V).repos['dodd-pack-fx']?.current === '1.2.0', JSON.stringify(ok));
  const replaced = spawnSync(process.execPath, [path.join(HERE, 'versions.mjs'), 'rollback', '--ws', ws, '--org', org, '--core', core], { encoding: 'utf8' });
  check('rollback preview after a replaced folder still names the kept -legacy folder',
    replaced.status === 1 && /moved into the versions layout/.test(replaced.stderr) && /dodd-pack-fx@0\.9\.0-legacy/.test(replaced.stderr), replaced.stdout + replaced.stderr);
  const store = path.join(V, 'dodd-pack-fx.git');
  check('I1: the store has core.autocrlf=false and core.eol=lf, so the release folder has the tag\'s LF bytes under a global autocrlf=true',
    git(TMP, '--git-dir', store, 'config', 'core.autocrlf') === 'false' && git(TMP, '--git-dir', store, 'config', 'core.eol') === 'lf' &&
    !fs.readFileSync(path.join(release12, 'notes.txt'), 'utf8').includes('\r'));


  // An install move names the whole selection, so the selections it saves stay complete; a rollback to
  // the selection from before the pack moved in is refused instead of half-done (council #373).
  const saved = JSON.parse(fs.readFileSync(path.join(ws, '.dodd', 'updates', 'selections', 'current.json'), 'utf8'));
  check('the install move\'s selection names every registered repo, not only the moved pack',
    ['dodd-core', 'dodd-pack-fx', 'dodd-pack-fy'].every((n) => saved.repos.some((r) => r.name === n)), JSON.stringify(saved.repos.map((r) => r.name)));
  const stateBefore = fs.readFileSync(path.join(V, 'state.json'));
  const vPort = String(await freePort());
  const rb = spawnSync(process.execPath, [path.join(HERE, 'versions.mjs'), 'rollback', '--ws', ws, '--core', core, '--port', vPort, '--yes'], { encoding: 'utf8', env: process.env });
  check('versions.mjs rollback after an install refuses (the previous selection has the pack with no link); state.json and the link are unchanged',
    rb.status !== 0 && /from before dodd-pack-fx moved into the versions layout/.test(rb.stderr) && fs.readFileSync(path.join(V, 'state.json')).equals(stateBefore) && samePath(fx, release12), rb.stdout + rb.stderr);

  // ---------- migration 0020 pack-installs (3.3): detect, apply through packs.mjs, a second apply has nothing to do ----------
  const org2 = path.join(TMP, 'org2');
  const V2 = path.join(org2, 'versions');
  const core2 = path.join(V2, 'dodd-core@0.52.0');
  put(core2, 'package.json', JSON.stringify({ name: 'dodd-core', version: '0.52.0' }));
  fs.mkdirSync(path.join(core2, 'modules'));
  put(core2, 'packages/job-config/package.json', '{}');
  flipLink(path.join(core2, 'packages', 'job-config', 'node_modules'), path.join(CORE, 'packages', 'job-config', 'node_modules'));
  outward.push(path.join(core2, 'packages', 'job-config', 'node_modules'));
  git(core2, 'init', '--quiet');
  git(core2, 'remote', 'add', 'origin', url('dodd-core')); // the clone URL of a catalog pack is derived from it
  writeState(V2, { repos: { 'dodd-core': { link: path.join(org2, 'dodd-core'), store: path.join(V2, 'dodd-core.git'), current: '0.52.0', previous: null } } });
  flipLink(path.join(org2, 'dodd-core'), core2);
  // Case C: a real catalog id (its module names identify the old copy). Case B: a release checkout.
  const autoFixture = path.join(TMP, 'auto-fixture');
  put(autoFixture, 'dodd.pack.yaml', 'schema: dodd.pack/1\nid: workspace-automation\nversion: 1.0.0\npackApi: 1\nhost:\n  core: ">=0.50.0 <1.0.0"\ncontributions: []\n');
  put(autoFixture, 'package.json', JSON.stringify({ name: 'dodd-pack-workspace-automation', version: '1.0.0', private: true, devDependencies: { esbuild: '0.28.1' } }));
  put(autoFixture, 'pnpm-lock.yaml', "lockfileVersion: '9.0'\n"); // its author's tools only: the moves below run without pnpm
  put(autoFixture, 'modules/workspace-automation/dodd.module.yaml', 'name: workspace-automation\n');
  origins['dodd-pack-workspace-automation'] = makeOrigin(TMP, 'dodd-pack-workspace-automation', autoFixture);
  origins['dodd-pack-fz'] = makeOrigin(TMP, 'dodd-pack-fz', FIXTURE, { edit: (src) => put(src, 'dodd.pack.yaml', fs.readFileSync(path.join(FIXTURE, 'dodd.pack.yaml'), 'utf8').replace('id: fx-two', 'id: fz-two')) });
  fs.appendFileSync(gitconfig, ['dodd-pack-workspace-automation', 'dodd-pack-fz'].map((r) => `[url "${fwd(origins[r].bare)}"]\n\tinsteadOf = ${url(r)}\n`).join(''));
  const oldAuto = path.join(org2, 'packages', 'dodd-pack-workspace-automation');
  put(oldAuto, 'package.json', JSON.stringify({ name: 'dodd-pack-workspace-automation', version: '0.1.0' }));
  put(oldAuto, 'modules/workspace-automation/dodd.module.yaml', 'name: workspace-automation\n');
  const fz = installRelease(origins['dodd-pack-fz'].bare, path.join(org2, 'packages', 'dodd-pack-fz'), { url: url('dodd-pack-fz') });
  const ws2 = path.join(org2, 'dodd');
  put(ws2, 'content/.keep', '');
  put(ws2, 'dodd.config.yaml', 'moduleRoots:\n  - ../packages/dodd-pack-workspace-automation/modules\n  - ../packages/dodd-pack-fz/modules\n');
  const port = String(await freePort());
  // What doctor lists (lib/pack-moves.mjs), then the packs.mjs commands it names, adds first.
  const ctx = { core: core2, ws: ws2, yaml: yamlLib(CORE) };
  const m1 = packMoves(ctx);
  check('pack moves list the checkout to add and the copy to install',
    m1?.add.length === 1 && samePath(m1.add[0], fz) && m1.install.length === 1 && m1.install[0].id === 'workspace-automation' && samePath(m1.install[0].dir, oldAuto) && m1.unknown.length === 0, JSON.stringify(m1));
  const steps = packMoveSteps(m1);
  check('the steps add checkouts first, then install catalog packs', steps.map(([v]) => v).join() === 'add,install', JSON.stringify(steps));
  // A pnpm that always fails stands first, so a call of it fails the move.
  const noPnpm = path.join(TMP, 'no-pnpm');
  put(noPnpm, 'pnpm.cmd', '@exit /b 1\r\n');
  put(noPnpm, 'pnpm', '#!/bin/sh\nexit 1\n');
  fs.chmodSync(path.join(noPnpm, 'pnpm'), 0o755);
  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toUpperCase() !== 'PATH')), PATH: noPnpm + path.delimiter + process.env.PATH, APPDATA: noPnpm, npm_config_prefix: noPnpm };
  for (const [verb, arg] of steps) {
    const code = spawnSync(process.execPath, [path.join(HERE, 'packs.mjs'), verb, arg, '--ws', ws2, '--core', core2, '--yes', '--port', port], { stdio: 'inherit', env }).status;
    check(`dodd packs ${verb} ${path.basename(arg)} exits 0`, code === 0, String(code));
  }
  check('the moves put both behind links to their release folders, the old copy kept as -legacy',
    isLink(fz) && isLink(oldAuto) && samePath(oldAuto, path.join(V2, 'dodd-pack-workspace-automation@1.0.0')) &&
    fs.existsSync(path.join(V2, 'dodd-pack-workspace-automation@0.1.0-legacy')) && readState(V2).repos['dodd-pack-fz']?.current === '1.0.0');
  const m2 = packMoves(ctx);
  check('after the moves nothing is listed (doctor is quiet)', m2 && !m2.add.length && !m2.install.length && !m2.unknown.length, JSON.stringify(m2));

  const needs = (files) => needsPackages((f) => files[f] ?? null);
  const lock = { 'pnpm-lock.yaml': '' };
  check('a release without a lock file, or with only its author\'s tools, needs no pnpm',
    !needs({ 'package.json': '{"dependencies":{"yaml":"2.9.0"}}' }) && !needs({ ...lock, 'package.json': '{"devDependencies":{"yaml":"2.9.0"},"scripts":{"build":"x"}}' }));
  check('one with packages to run with, a workspace, an install script or an unreadable package.json does',
    ['{"dependencies":{"yaml":"2.9.0"}}', '{"optionalDependencies":{"yaml":"2.9.0"}}', '{"peerDependencies":{"yaml":"2.9.0"}}', '{"scripts":{"postinstall":"x"}}', '{', 'null'].every((t) => needs({ ...lock, 'package.json': t })) &&
    needs({ ...lock, 'package.json': '{}', 'pnpm-workspace.yaml': '' }) && needs(lock));

  // A fresh install: the org has no packages/ folder yet (the CLI makes only dodd-core, versions/ and the
  // workspace). `dodd packs install` makes it for the pack's link instead of failing with ENOENT.
  const org3 = path.join(TMP, 'fresh org');
  const V3 = path.join(org3, 'versions');
  const core3 = path.join(V3, 'dodd-core@0.52.0');
  put(core3, 'package.json', JSON.stringify({ name: 'dodd-core', version: '0.52.0' }));
  fs.mkdirSync(path.join(core3, 'modules'));
  put(core3, 'packages/job-config/package.json', '{}');
  flipLink(path.join(core3, 'packages', 'job-config', 'node_modules'), path.join(CORE, 'packages', 'job-config', 'node_modules'));
  outward.push(path.join(core3, 'packages', 'job-config', 'node_modules'));
  writeState(V3, { repos: { 'dodd-core': { link: path.join(org3, 'dodd-core'), store: path.join(V3, 'dodd-core.git'), current: '0.52.0', previous: null } } });
  flipLink(path.join(org3, 'dodd-core'), core3);
  const ws3 = path.join(org3, 'dodd');
  put(ws3, 'content/.keep', '');
  put(ws3, 'dodd.config.yaml', 'instance:\n  kind: personal\n');
  const opts3 = { ws: ws3, coreRoot: core3, coreVersion: '0.52.0' };
  const fresh = await applyMove(planInstall({ ...opts3, id: 'fx-two', url: url('dodd-pack-fx'), catalog }), opts3);
  const freshLink = path.join(org3, 'packages', 'dodd-pack-fx');
  check('install into a fresh org with no packages/ folder makes it and links the release there',
    fresh.ok && isLink(freshLink) && fs.existsSync(path.join(freshLink, 'modules', 'fx-alpha')) && readState(V3).repos['dodd-pack-fx']?.current === '1.2.0' && !pendingTransaction(ws3), JSON.stringify(fresh));

  // add/install refuse only for a dashboard that runs from this org's pack folders: a stand-in dashboard on an
  // ephemeral port answers /api/workspace-config with the workspace it serves.
  let serves = null;
  const stand = http.createServer((req, res) => {
    if (serves === 'not-json') { res.end('hello'); return; }
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ path: serves.endsWith('.txt') ? serves : path.join(serves, 'dodd.config.yaml') }));
  });
  await new Promise((resolve) => stand.listen(0, '127.0.0.1', resolve));
  const standPort = stand.address().port;
  try {
    serves = path.join(TMP, 'another org', 'dodd');
    check('a dashboard of a workspace in another org does not block a pack install', await dashboardBlocks({ port: standPort, org: org3 }) === null);
    serves = ws3;
    check('this workspace\'s dashboard blocks it', /the dashboard of .* listens on port \d+: stop it first/.test(await dashboardBlocks({ port: standPort, org: org3 }) ?? ''));
    serves = path.join(org3, 'second');
    check('another workspace of the same org blocks it (it loads the same packages/)', /stop it first/.test(await dashboardBlocks({ port: standPort, org: org3 }) ?? ''));
    // The same name in capitals: the same folder on Windows, another one on Linux.
    const capitals = path.join(path.dirname(org3), path.basename(org3).toUpperCase());
    serves = path.join(capitals, 'dodd');
    check('a folder that differs only in upper and lower case blocks it only where it is the same folder', (await dashboardBlocks({ port: standPort, org: org3 }) !== null) === fs.existsSync(capitals));
    serves = path.join(path.dirname(org3), 'elsewhere', 'notes.txt');
    check('a listener whose config path is not a Dodd config file is not taken at its word', /does not say which workspace/.test(await dashboardBlocks({ port: standPort, org: org3 }) ?? ''));
    serves = 'not-json';
    check('a listener that does not say which workspace it serves blocks it', /does not say which workspace/.test(await dashboardBlocks({ port: standPort, org: org3 }) ?? ''));
  } finally { await new Promise((resolve) => stand.close(resolve)); }
  check('nothing listening does not block it', await dashboardBlocks({ port: standPort, org: org3 }) === null);
  // A second install of this org moved to another port (its launcher's claim) blocks it, whatever port was probed.
  const moved = await dashboardBlocks({ port: standPort, org: org3, claimed: () => ({ ws: ws3, port: 48472 }) });
  check('a dashboard of this org claimed on another port blocks it', /the dashboard of .* listens on port 48472: stop it first/.test(moved ?? ''), moved);
  // A live claim of this org's workspace on the probed port itself, before anything listens (a startup build).
  const releaseClaim = registerDashboardOwner(ws3, standPort);
  try {
    const building = await dashboardBlocks({ port: standPort, org: org3 });
    check('a live claim on the probed port blocks it before anything listens', releaseClaim.claimed && new RegExp(`listens on port ${standPort}: stop it first`).test(building ?? ''), building);
  } finally { releaseClaim(); }
  check('a released claim no longer blocks it', await dashboardBlocks({ port: standPort, org: org3 }) === null);
  // A workspace that still has its config under the old name runs from the same pack folders.
  const oldName = path.join(org3, 'old name');
  fs.mkdirSync(path.join(oldName, '.dodd'), { recursive: true });
  fs.writeFileSync(path.join(oldName, 'jarvis.config.yaml'), 'instance:\n  name: old\n');
  const releaseOld = registerDashboardOwner(oldName, 48473);
  try {
    const old = await dashboardBlocks({ port: standPort, org: org3 });
    check('a live claim of a workspace with the old config name blocks it', releaseOld.claimed && /listens on port 48473: stop it first/.test(old ?? ''), old);
  } finally { releaseOld(); fs.rmSync(oldName, { recursive: true, force: true }); }
  const errs = [];
  for (const bad of ['0', 'abc', '70000', '0xBB82']) {
    const code = await packsMain(['install', 'fx-two', '--ws', ws3, '--core', core3, '--port', bad, '--yes'], { out: () => {}, err: (m) => errs.push(m) });
    check(`packs --port ${bad} is refused before anything runs`, code === 2 && /a port number from 1 to 65535/.test(errs.at(-1) ?? ''), errs.at(-1));
  }

  // ---------- a core without a Git origin (`npx @dodd-zone/dodd setup` installs a release artifact) ----------
  const orgWith = (name) => {
    const o = path.join(TMP, name);
    const versions = path.join(o, 'versions');
    const c = path.join(versions, 'dodd-core@0.52.0');
    put(c, 'package.json', JSON.stringify({ name: 'dodd-core', version: '0.52.0' }));
    fs.mkdirSync(path.join(c, 'modules'));
    put(c, 'packages/job-config/package.json', '{}');
    const dep = path.join(c, 'packages', 'job-config', 'node_modules');
    flipLink(dep, path.join(CORE, 'packages', 'job-config', 'node_modules'));
    outward.push(dep);
    writeState(versions, { repos: { 'dodd-core': { link: path.join(o, 'dodd-core'), store: path.join(versions, 'dodd-core.git'), current: '0.52.0', previous: null } } });
    flipLink(path.join(o, 'dodd-core'), c);
    const w = path.join(o, 'dodd');
    put(w, 'content/.keep', '');
    put(w, 'dodd.config.yaml', 'instance:\n  kind: personal\n');
    return { org: o, versions, core: c, opts: { ws: w, coreRoot: c, coreVersion: '0.52.0' }, store: path.join(versions, 'dodd-pack-fx.git') };
  };
  const setOrigin = (dir, remote) => { git(TMP, 'init', '-q', dir); git(dir, 'remote', 'add', 'origin', remote); };
  const fxPlan = (o, extra = {}) => planInstall({ ...o.opts, id: 'fx-two', catalog, ...extra });
  const trustedUrl = 'https://github.com/Dodd-Zone/dodd-pack-fx.git';

  // A repository around the install (dotfiles, say) is not the core's origin.
  const rel = orgWith('release install');
  setOrigin(rel.org, 'https://github.com/someone-else/dotfiles.git');
  put(rel.core, 'dodd-release.json', JSON.stringify({ repo: 'Dodd-Zone/dodd' }));
  const relPlan = fxPlan(rel);
  check('a core without a Git origin takes the address from the catalog\'s trusted source', relPlan.ok && relPlan.url === trustedUrl, JSON.stringify(relPlan));
  const relDone = relPlan.ok ? await applyMove(relPlan, rel.opts) : relPlan;
  const relLink = path.join(rel.org, 'packages', 'dodd-pack-fx');
  check('and the pack installs', relDone.ok && isLink(relLink) && readState(rel.versions).repos['dodd-pack-fx']?.current === '1.2.0', JSON.stringify(relDone));
  release(fxSrc, '1.3.0', (src) => {
    put(src, 'dodd.pack.yaml', fs.readFileSync(path.join(FIXTURE, 'dodd.pack.yaml'), 'utf8').replace('version: 1.0.0', 'version: 1.3.0'));
    put(src, 'package.json', JSON.stringify({ name: 'fx-two', version: '1.3.0', private: true }));
  });
  const fetched = relDone.ok ? fetchTags(relLink) : { ok: false };
  check('and it can be updated afterwards: the updater\'s fetch in the installed folder finds the newer release',
    fetched.ok && repoState(relLink).tags.includes('1.3.0'), JSON.stringify(fetched));
  // The way back's preview: a pack that was new at its install never "moved", and has no -legacy folder.
  const preview = (o) => spawnSync(process.execPath, [path.join(HERE, 'versions.mjs'), 'rollback', '--ws', o.opts.ws, '--org', o.org, '--core', o.core], { encoding: 'utf8' });
  const back = preview(rel);
  const said = back.stdout + back.stderr;
  check('rollback preview after a new install: cannot go back past it, names no move and no -legacy folder',
    back.status === 1 && /cannot go back past this pack install: dodd-pack-fx was newly installed/.test(said) && !/moved into|-legacy/.test(said), said);
  const unknown = planInstall({ ...rel.opts, id: 'no-such-pack', catalog });
  check('an unknown pack is refused', !unknown.ok && unknown.code === 'not-in-catalog', JSON.stringify(unknown));

  const foreignRelease = orgWith('foreign release');
  put(foreignRelease.core, 'dodd-release.json', JSON.stringify({ repo: 'someone-else/dodd' }));
  const fr = fxPlan(foreignRelease);
  check('a release core of a foreign owner is refused; nothing is cloned', !fr.ok && fr.code === 'needs-url' && !fs.existsSync(foreignRelease.store), JSON.stringify(fr));
  const foreignGit = orgWith('foreign checkout');
  setOrigin(foreignGit.core, 'https://github.com/someone-else/dodd.git');
  const fg = fxPlan(foreignGit);
  check('a Git core with a foreign origin is refused as before; nothing is cloned', !fg.ok && fg.code === 'needs-url' && !fs.existsSync(foreignGit.store), JSON.stringify(fg));
  const ownGit = orgWith('git install');
  setOrigin(ownGit.core, url('dodd'));
  const og = fxPlan(ownGit);
  check('a Git core with a trusted origin still takes the address from that origin', og.ok && og.url === url('dodd-pack-fx'), JSON.stringify(og));

  // A failed install leaves nothing half done.
  const tooNew = orgWith('no fitting release');
  const none = fxPlan(tooNew, { coreVersion: '9.0.0' });
  check('a refused plan removes the store it cloned', !none.ok && none.code === 'no-compatible-release' && !fs.existsSync(tooNew.store), JSON.stringify(none));
  const broken = orgWith('failing prepare');
  let thrown = null;
  await applyMove(fxPlan(broken), { ...broken.opts, install: () => { throw new Error('fixture: pnpm failed'); } }).catch((e) => { thrown = e; });
  const left = fs.readdirSync(broken.versions).filter((f) => f.startsWith('dodd-pack-fx'));
  check('a failing prepare leaves neither the release folder nor the store', /pnpm failed/.test(thrown?.message ?? '') && left.length === 0, `${thrown?.message} ${left}`);
  const heldOrg = orgWith('held store');
  let first = null;
  const busy = (point) => { if (point === 'cleanup') throw Object.assign(new Error('held'), { code: 'EPERM' }); };
  await applyMove(fxPlan(heldOrg), { ...heldOrg.opts, install: () => { throw new Error('fixture: pnpm failed'); }, fault: busy }).catch((e) => { first = e; });
  check('a failed clean-up keeps the first reason, names what stays and leaves it whole',
    /^fixture: pnpm failed; could not remove .*dodd-pack-fx\.git \(EPERM\)/.test(first?.message ?? '') && fs.existsSync(path.join(heldOrg.store, 'HEAD')), first?.message);
  const both = orgWith('held release');
  let second = null;
  const heldRelease = (point) => { if (point === 'cleanup:release') throw Object.assign(new Error('held'), { code: 'EPERM' }); };
  await applyMove(fxPlan(both), { ...both.opts, install: () => { throw new Error('fixture: pnpm failed'); }, fault: heldRelease }).catch((e) => { second = e; });
  check('a release folder that stays is named together with its store',
    /could not remove .*dodd-pack-fx@[\d.]+ \(EPERM\), .*dodd-pack-fx\.git: delete/.test(second?.message ?? ''), second?.message);
  const proto = planInstall({ ...heldOrg.opts, id: 'constructor', catalog });
  check('a name every object has is no pack', !proto.ok && proto.code === 'not-in-catalog', JSON.stringify(proto));

  // An address that is not a trusted source is never fetched from, and its packages are never installed.
  const evil = path.join(TMP, 'evil.git');
  git(TMP, 'clone', '-q', '--bare', origins['dodd-pack-fx'].bare, evil);
  const evilUrl = 'https://github.com/someone-else/dodd-pack-fx.git';
  fs.appendFileSync(gitconfig, `[url "${fwd(evil)}"]\n\tinsteadOf = ${evilUrl}\n`);
  const asked = orgWith('foreign url');
  const au = fxPlan(asked, { url: evilUrl });
  check('a foreign --url is refused before anything is fetched', !au.ok && au.code === 'untrusted-origin' && !fs.existsSync(asked.store), JSON.stringify(au));
  const stale = orgWith('foreign store');
  git(TMP, 'clone', '-q', '--bare', evil, stale.store);
  git(TMP, '--git-dir', stale.store, 'remote', 'set-url', 'origin', evilUrl);
  const st = fxPlan(stale);
  check('a store with a foreign origin is refused before a fetch, and the message names it',
    !st.ok && st.code === 'untrusted-origin' && st.message.includes(stale.store) && !fs.existsSync(path.join(stale.store, 'refs', 'dodd')), JSON.stringify(st));
  const swapped = orgWith('swapped origin');
  const sw = fxPlan(swapped);
  check('the plan for the swapped-origin case is made', sw.ok, JSON.stringify(sw));
  git(TMP, '--git-dir', swapped.store, 'remote', 'set-url', 'origin', evilUrl);
  let ran = 0;
  const early = await applyMove(sw, { ...swapped.opts, install: () => { ran += 1; } });
  check('a release that does not verify is refused before its packages are installed', !early.ok && early.code === 'untrusted-origin' && ran === 0, `${JSON.stringify(early)} ran ${ran}`);

  // Through the command: the preview keeps no store; --yes writes moduleRoots itself.
  fs.appendFileSync(gitconfig, `[url "${fwd(origins['dodd-pack-workspace-automation'].bare)}"]\n\tinsteadOf = https://github.com/Dodd-Zone/dodd-pack-workspace-automation.git\n`);
  const install = async (o) => {
    const said = [];
    const to = (m) => said.push(m);
    const run = (...more) => packsMain(['install', 'workspace-automation', '--ws', o.opts.ws, '--core', o.core, '--port', String(listen), ...more], { out: to, err: to });
    const previewCode = await run();
    const kept = fs.readdirSync(o.versions).filter((f) => f.includes('dodd-pack'));
    const code = await run('--yes');
    return { previewCode, kept, code, said: said.join('\n') };
  };
  const listen = await freePort();
  const written = orgWith('config written');
  const config = path.join(written.opts.ws, 'dodd.config.yaml');
  put(written.opts.ws, 'dodd.config.yaml', 'moduleRoots: []\n# a comment of the user\nidentity:\n  name: Ada\n');
  const w = await install(written);
  check('a preview keeps no store', w.previewCode === 0 && w.kept.length === 0, `${w.kept} ${w.said}`);
  const after = fs.readFileSync(config, 'utf8');
  check('packs install writes moduleRoots itself and keeps the comments',
    w.code === 0 && yamlLib(CORE).parse(after).moduleRoots?.[0] === '../packages/dodd-pack-workspace-automation/modules' && after.includes('# a comment of the user'), `${after}\n${w.said}`);
  // A preview clones under a name of its own, so a store an install begins meanwhile stays.
  const beside = orgWith('preview beside an install');
  const looked = planInstall({ ...beside.opts, id: 'workspace-automation', preview: true });
  const begun = planInstall({ ...beside.opts, id: 'workspace-automation' });
  discardPlan(looked);
  check('a preview removes only its own store', looked.ok && begun.ok && looked.store !== begun.store && !fs.existsSync(looked.store) && fs.existsSync(begun.store), JSON.stringify({ looked, begun }));
  const unreadable = orgWith('config unreadable');
  const bad = 'moduleRoots: [\n';
  put(unreadable.opts.ws, 'dodd.config.yaml', bad);
  const u = await install(unreadable);
  check('a config that cannot be read is not touched, and both lines are printed',
    u.code === 0 && fs.readFileSync(path.join(unreadable.opts.ws, 'dodd.config.yaml'), 'utf8') === bad && u.said.includes('could not be read') && u.said.includes('Add this entry to moduleRoots; if it is empty or [], replace it:\nmoduleRoots:\n  - ../packages/dodd-pack-workspace-automation/modules'), `code ${u.code}: ${u.said.slice(-450)}`);

} finally {
  for (const link of outward) { try { if (fs.lstatSync(link).isSymbolicLink()) (process.platform === 'win32' ? fs.rmdirSync : fs.unlinkSync)(link); } catch { /* gone */ } }
  try { fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 3 }); } catch (e) { console.log(`(cleanup: ${e.message})`); }
}

console.log(`pack-install selftest: ${passed}/${passed + failed} passed (${process.platform}/${process.arch})`);
process.exit(failed ? 1 : 0);
