#!/usr/bin/env node
// Self-test for the two runtime modes of the dashboard launcher (start-dashboard.mjs):
// a source tree installs (pnpm), repairs native modules and runs `next dev`; a release
// artifact (dodd-release.json at the core's root) skips the install, still repairs
// native modules, and runs `next start` on its shipped .next. Also: the supervised web
// role, the dist folder on every port, and the `dist` field of /api/health. Fixture
// folders in a temp dir; nothing is installed or started. core-only-smoke.mjs --core
// <artifact> runs a real artifact end to end.
//
//   node ops/scripts/start-dashboard.selftest.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { prepareStartup } from './start-dashboard.mjs';
import { dashboardEnvironment, nextDashboardArgs } from './lib/launch-port.mjs';
import { CONFIG_FILES, WEB_END, closeNextProject, linkFolder, nextBin, nextProject, nextWebCommand } from './lib/next-project.mjs';
import { productionRoles, startSupervised } from './lib/supervised-start.mjs';
import { artifactStartProblem } from './lib/doctor-artifact.mjs';
import { MANIFEST_FILE, RECEIPT_FILE, sha256File } from './lib/release-artifact.mjs';
import { ensureNativeRecorded } from './lib/native-repair.mjs';
import { runPnpm } from './lib/pnpm.mjs';
import { RELEASE_MANIFEST, coreDist, strayManifest } from '../../packages/core-lib/src/core-dist.mjs';
import { buildHealthReport, collectHealth } from '../../packages/core-lib/src/service-health.mjs';
import { check, failed, passed } from '../../packages/core-lib/src/selftest-check.mjs';

// The caller's own DODD_* switches (a port, a workspace, a job) must not steer what is tested here.
for (const k of Object.keys(process.env)) if (k.startsWith('DODD_') && !k.startsWith('DODD_SELFTEST_')) delete process.env[k];

const CORE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dodd-start-dashboard-'));
try {
  const source = path.join(tmp, 'source core');
  const artifact = path.join(tmp, 'artifact core');
  for (const root of [source, artifact]) fs.mkdirSync(path.join(root, 'apps', 'control-plane'), { recursive: true });
  fs.writeFileSync(path.join(artifact, RELEASE_MANIFEST), '{}\n');

  check('one manifest name for the launcher and the artifact library', RELEASE_MANIFEST === MANIFEST_FILE, RELEASE_MANIFEST);
  check('a folder without dodd-release.json is a source tree', coreDist(source) === 'source');
  check('a folder with dodd-release.json is a release artifact', coreDist(artifact) === 'artifact');
  check('this checkout is a source tree', coreDist(CORE) === 'source');
  // A manifest in a git checkout is a stray file: the checkout stays a source tree.
  const stray = path.join(tmp, 'stray checkout');
  fs.mkdirSync(path.join(stray, '.git'), { recursive: true });
  fs.writeFileSync(path.join(stray, RELEASE_MANIFEST), '{}\n');
  check('a manifest in a git checkout does not make it an artifact', coreDist(stray) === 'source' && strayManifest(stray));
  check('a plain artifact has no stray manifest', !strayManifest(artifact) && !strayManifest(source));
  const dirNamed = path.join(tmp, 'folder named like the manifest');
  fs.mkdirSync(path.join(dirNamed, RELEASE_MANIFEST), { recursive: true });
  check('a folder named dodd-release.json is not a manifest', coreDist(dirNamed) === 'source');
  check('the manifest is git-ignored in a checkout', /^\/dodd-release\.json$/m.test(fs.readFileSync(path.join(CORE, '.gitignore'), 'utf8')));

  // prepareStartup, both modes, with recording runners.
  const prepare = (root, pnpmStatus = 0, checkArtifact = () => null) => {
    const calls = [];
    const env = { PATH: process.env.PATH ?? '', DODD_MCP_BRIDGE_TOKEN: 'fixture-token', DODD_FIXTURE: 'kept' };
    let error = null;
    let res = null;
    try {
      res = prepareStartup({
        env, root, dashboard: path.join(root, 'apps', 'control-plane'), checkArtifact,
        pnpmRunner: (args, opts) => { calls.push({ tool: 'pnpm', args, env: opts.env }); return pnpmStatus; },
        nativeRunner: (cmd, args, opts) => calls.push({ tool: 'native', script: path.basename(args[0]), cwd: opts.cwd, env: opts.env }),
      });
    } catch (e) {
      error = e;
    }
    return { calls, res, error };
  };
  const src = prepare(source);
  check('source: pnpm install, then ensure-native', JSON.stringify(src.calls.map((c) => c.tool)) === '["pnpm","native"]', src.calls);
  check('source: the install is `pnpm install`', JSON.stringify(src.calls[0]?.args) === '["install"]');
  check('source: install hooks never see bridge credentials', src.calls.every((c) => !('DODD_MCP_BRIDGE_TOKEN' in c.env)) && src.calls[0].env.DODD_FIXTURE === 'kept');
  check('source: the dashboard keeps its bridge credentials', src.res?.dashboardEnv.DODD_MCP_BRIDGE_TOKEN === 'fixture-token');
  check('source: reports dist source', src.res?.dist === 'source');
  const failedInstall = prepare(source, 3);
  check('source: a failed install stops the start before ensure-native', /dependency installation failed \(3\)/.test(failedInstall.error?.message ?? '') && failedInstall.calls.length === 1);

  // Exercise the real launcher and pnpm wrapper with an isolated npm installation.
  const appData = path.join(tmp, 'appdata');
  const entry = path.join(appData, 'npm', 'node_modules', 'pnpm', 'bin', 'pnpm.mjs');
  fs.mkdirSync(path.dirname(entry), { recursive: true });
  fs.writeFileSync(entry, `
    import fs from 'node:fs';
    if (process.argv[2] === '--version') console.log(process.env.FIXTURE_PNPM_VERSION);
    else fs.writeFileSync('pnpm-installed', process.argv.slice(2).join(' '));
  `);
  const env = { ...process.env, APPDATA: appData, FIXTURE_PNPM_VERSION: '9.15.0' };
  const manifest = path.join(source, 'package.json');
  const marker = path.join(source, 'pnpm-installed');
  fs.writeFileSync(manifest, JSON.stringify({ packageManager: 'pnpm@10.33.2' }));
  let nativeRan = false;
  let versionError;
  const start = (fixtureEnv) => prepareStartup({ root: source, env: fixtureEnv, nativeRunner: () => { nativeRan = true; } });
  try { start(env); } catch (e) { versionError = e; }
  check('source: the wrong pnpm version stops before install and native repair',
    /requires pnpm 10\.33\.2.*found 9\.15\.0.*npm install --global pnpm@10\.33\.2/.test(versionError?.message ?? '')
    && !nativeRan && !fs.existsSync(marker), versionError?.message);
  fs.rmSync(marker, { force: true });
  start({ ...env, FIXTURE_PNPM_VERSION: '10.33.2' });
  check('source: the pinned pnpm version installs and runs native repair', nativeRan && fs.existsSync(marker));
  fs.rmSync(marker);

  // The same install wrapper runs for checked-out versions and packs, whose pins can differ.
  fs.writeFileSync(manifest, JSON.stringify({ packageManager: 'pnpm@9.15.0+sha512.0123' }));
  const install = () => runPnpm(['install', '--frozen-lockfile'], { cwd: source, env });
  check('version install: uses the target manifest pin, including an integrity suffix', install() === 0 && fs.readFileSync(marker, 'utf8') === 'install --frozen-lockfile');
  fs.rmSync(marker);
  fs.writeFileSync(manifest, '{}');
  check('version install: historical manifests without a pin still install', install() === 0 && fs.existsSync(marker));

  const art = prepare(artifact, 3);
  check('artifact: no pnpm install (even when pnpm would fail)', !art.calls.some((c) => c.tool === 'pnpm') && !art.error, art.calls);
  check('artifact: ensure-native still runs in the core folder', art.calls.length === 1 && art.calls[0].script === 'ensure-native.mjs' && art.calls[0].cwd === artifact, art.calls);
  check('artifact: ensure-native never sees bridge credentials', !('DODD_MCP_BRIDGE_TOKEN' in art.calls[0].env));
  check('artifact: reports dist artifact', art.res?.dist === 'artifact');
  // An artifact that fails the launcher's check never starts: nothing runs, the reason is named.
  const broken = prepare(artifact, 0, () => 'fixture problem: reinstall this release');
  check('artifact: a failed artifact check stops the start before anything runs', /^release artifact check failed: fixture problem/.test(broken.error?.message ?? '') && broken.calls.length === 0, broken.error?.message);
  const real = prepare(artifact, 0, artifactStartProblem);
  check('artifact: the real check refuses an empty manifest', /release artifact check failed: dodd-release\.json is not a valid release manifest/.test(real.error?.message ?? '') && real.calls.length === 0, real.error?.message);

  // A repaired better-sqlite3 binary is recorded in the install receipt (lib/native-repair.mjs), as the
  // core's own artifact install records it, so the folder still verifies; nothing else is ever recorded.
  const NATIVE = 'node_modules/better-sqlite3/build/Release/better_sqlite3.node';
  const installed = path.join(tmp, 'installed artifact');
  const bin = path.join(installed, ...NATIVE.split('/'));
  const receiptOf = () => JSON.parse(fs.readFileSync(path.join(installed, RECEIPT_FILE), 'utf8'));
  const reset = (bytes, repaired = {}) => {
    fs.mkdirSync(path.dirname(bin), { recursive: true });
    fs.writeFileSync(bin, bytes);
    fs.writeFileSync(path.join(installed, RELEASE_MANIFEST), JSON.stringify({ files: [{ path: NATIVE, sha256: sha256File(bin) }] }));
    fs.writeFileSync(path.join(installed, RECEIPT_FILE), JSON.stringify({ schema: 'dodd.install-receipt/1', repaired }));
  };
  const rebuild = (bytes, status = 0) => () => { fs.writeFileSync(bin, bytes); return status; };
  reset('built for node 24');
  let r = ensureNativeRecorded(installed, rebuild('rebuilt for node 26'));
  check('native repair: a replaced binary of the release is recorded with its new digest',
    r.status === 0 && r.recorded && receiptOf().repaired[NATIVE] === sha256File(bin) && receiptOf().schema === 'dodd.install-receipt/1', r);
  r = ensureNativeRecorded(installed, rebuild('rebuilt again for node 28'));
  check('native repair: a second repair over a recorded one is recorded too', r.recorded && receiptOf().repaired[NATIVE] === sha256File(bin), r);
  reset('built for node 24');
  r = ensureNativeRecorded(installed, () => 0);
  check('native repair: a binary that already loads is left and nothing is recorded', !r.recorded && JSON.stringify(receiptOf().repaired) === '{}', r);
  r = ensureNativeRecorded(installed, rebuild('half written', 1));
  check('native repair: a failed repair is not recorded', r.status === 1 && !r.recorded && JSON.stringify(receiptOf().repaired) === '{}', r);
  reset('built for node 24');
  fs.writeFileSync(bin, 'tampered');
  r = ensureNativeRecorded(installed, rebuild('rebuilt for node 26'));
  check('native repair: a binary that was not the release\'s before is never recorded', !r.recorded && /not the release's/.test(r.note ?? '') && JSON.stringify(receiptOf().repaired) === '{}', r);
  check('native repair: a core without a receipt (a source tree) only runs it', ensureNativeRecorded(source, () => 0).recorded === false);
  reset('built for node 24');
  fs.writeFileSync(path.join(installed, RELEASE_MANIFEST), JSON.stringify({ files: [{ path: NATIVE, sha256: sha256File(bin) }] }));
  const viaStart = (() => { try { return prepareStartup({ env: {}, root: installed, dist: 'artifact', checkArtifact: () => null, pnpmRunner: () => 1,
    nativeRunner: () => fs.writeFileSync(bin, 'rebuilt by start') }); } catch (e) { return e; } })();
  check('artifact start: the launcher\'s repair is recorded in the receipt', !(viaStart instanceof Error) && receiptOf().repaired[NATIVE] === sha256File(bin), viaStart?.message);

  // The Next command and its dist folder.
  check('source runs next dev, artifact next start', nextDashboardArgs(4000)[0] === 'dev' && nextDashboardArgs(4000, 'artifact')[0] === 'start');
  check('both bind loopback on the chosen port', JSON.stringify(nextDashboardArgs(4000, 'artifact').slice(1)) === '["-H","127.0.0.1","-p","4000"]');
  check('source: a selected port gets its own dist folder', dashboardEnvironment({}, 4000).DODD_DIST_DIR === '.next-port-4000');
  check('artifact: the shipped .next on a selected port', dashboardEnvironment({}, 4000, 'artifact').DODD_DIST_DIR === '.next');
  check('artifact: the shipped .next over an inherited dist folder', dashboardEnvironment({ DODD_DIST_DIR: '.next-port-4000' }, 4000, 'artifact').DODD_DIST_DIR === '.next');
  check('artifact: the port is still passed on', dashboardEnvironment({}, 4000, 'artifact').PORT === '4000' && dashboardEnvironment({}, 4000, 'artifact').DODD_DASHBOARD_PORT === '4000');

  const artDash = path.join(artifact, 'apps', 'control-plane');
  fs.writeFileSync(path.join(artDash, 'package.json'), '{"name":"@dodd/control-plane"}\n');
  const throwsMsg = (fn) => { try { fn(); return null; } catch (e) { return e.message; } };
  check('artifact: no Next in the artifact fails loudly', /Next is not installed in this release artifact/.test(throwsMsg(() => nextWebCommand(artDash, {}, 4000, 'artifact')) ?? ''));
  // A Next above the core folder (resolution walks up) is not the artifact's own.
  const parent = path.join(tmp, 'parent with next');
  const inner = path.join(parent, 'inner core', 'apps', 'control-plane');
  fs.mkdirSync(path.join(parent, 'node_modules', 'next', 'dist', 'bin'), { recursive: true });
  fs.writeFileSync(path.join(parent, 'node_modules', 'next', 'package.json'), '{"name":"next","version":"0.0.0"}\n');
  fs.writeFileSync(path.join(parent, 'node_modules', 'next', 'dist', 'bin', 'next'), '');
  fs.mkdirSync(inner, { recursive: true });
  fs.writeFileSync(path.join(inner, 'package.json'), '{"name":"@dodd/control-plane"}\n');
  check('artifact: a Next outside the core is refused', /Next resolves outside this release artifact/.test(throwsMsg(() => nextBin(inner, 'artifact')) ?? ''));
  // A release artifact's install is hoisted: Next sits in the core's root node_modules, not the dashboard's.
  const hoisted = path.join(artifact, 'node_modules', 'next');
  fs.mkdirSync(path.join(hoisted, 'dist', 'bin'), { recursive: true });
  fs.writeFileSync(path.join(hoisted, 'package.json'), '{"name":"next","version":"0.0.0"}\n');
  fs.writeFileSync(path.join(hoisted, 'dist', 'bin', 'next'), '');
  const hoistedWeb = nextWebCommand(artDash, dashboardEnvironment({}, 4000, 'artifact'), 4000, 'artifact');
  check('artifact: next start from the dashboard folder itself', hoistedWeb.cwd === artDash && hoistedWeb.args[1] === 'start' && hoistedWeb.command === process.execPath, hoistedWeb);
  check('artifact: the hoisted Next in the core root is found', hoistedWeb.args[0] === path.join(hoisted, 'dist', 'bin', 'next'), hoistedWeb.args[0]);
  // The core reached through an alias: a junction (the versions layout's link), and a resolver that keeps the
  // alias spelling the way Node does on a mapped (subst) drive. Both sides are compared as real paths.
  const alias = path.join(tmp, 'artifact alias');
  fs.symlinkSync(artifact, alias, 'junction');
  const viaAlias = throwsMsg(() => nextBin(path.join(alias, 'apps', 'control-plane'), 'artifact'));
  check('artifact through a junction: its Next is found', viaAlias === null, viaAlias);
  const aliasSpelling = (from, id) => path.join(alias, 'node_modules', 'next', 'dist', 'bin', 'next');
  const viaSubst = throwsMsg(() => nextBin(path.join(alias, 'apps', 'control-plane'), 'artifact', { resolve: aliasSpelling }));
  check('artifact: a resolver that keeps the alias spelling (a subst drive) is not refused', viaSubst === null, viaSubst);
  check('artifact: the alias still cannot reach a Next outside the core', /outside this release artifact/.test(throwsMsg(() => nextBin(path.join(alias, 'apps', 'control-plane'), 'artifact', { resolve: () => path.join(parent, 'node_modules', 'next', 'dist', 'bin', 'next') })) ?? ''));
  check('source: Next stays the dashboard-local one', nextWebCommand(path.join(source, 'apps', 'control-plane'), {}, 38472).args[0] === path.join(source, 'apps', 'control-plane', 'node_modules', 'next', 'dist', 'bin', 'next'));
  check('artifact: no private project mirror on a selected port', !fs.readdirSync(artDash).some((n) => n.startsWith('.next-launch-')), fs.readdirSync(artDash));

  // The links of a selected port (.next-launch-<port>) after the core's folder was renamed or moved.
  const LINKED = ['components', 'lib', 'public', 'node_modules', 'scripts'];
  const dashOf = (core) => path.join(core, 'apps', 'control-plane');
  const makeCore = (core, mark) => {
    for (const name of LINKED) {
      fs.mkdirSync(path.join(dashOf(core), name), { recursive: true });
      fs.writeFileSync(path.join(dashOf(core), name, 'mark.txt'), mark);
    }
  };
  const startLinks = (core) => { const project = nextProject(dashOf(core), {}, 4000); closeNextProject(project); return project; };
  const linksTo = (project, core, mark) => LINKED.every((name) => fs.lstatSync(path.join(project, name)).isSymbolicLink()
    && fs.realpathSync.native(path.join(project, name)) === fs.realpathSync.native(path.join(dashOf(core), name))
    && fs.readFileSync(path.join(project, name, 'mark.txt'), 'utf8') === mark);
  const marksOf = (core) => LINKED.map((name) => fs.readFileSync(path.join(dashOf(core), name, 'mark.txt'), 'utf8')).join();
  const first = path.join(tmp, 'moving core');
  makeCore(first, 'A');
  check('links: a first start makes them', linksTo(startLinks(first), first, 'A'));
  let at = first;
  fs.mkdirSync(path.join(tmp, 'another parent'));
  for (const [what, to] of [['renamed', path.join(tmp, 'renamed')], ['moved to another folder, with a space', path.join(tmp, 'another parent', 'the core')], ['renamed back', first]]) {
    fs.renameSync(at, to);
    at = to;
    let ok = false;
    const why = throwsMsg(() => { ok = linksTo(startLinks(to), to, 'A'); });
    check(`links: a core that was ${what} starts, and they lead to its new place`, ok && why === null, why);
  }
  const kept = fs.lstatSync(path.join(dashOf(at), '.next-launch-4000', 'lib'), { bigint: true });
  startLinks(at);
  const again = fs.lstatSync(path.join(dashOf(at), '.next-launch-4000', 'lib'), { bigint: true });
  check('links: right ones are not made anew (a running dashboard may use them)', kept.ino === again.ino && kept.ctimeNs === again.ctimeNs);
  // Another core under the old name: the links work, but lead to the wrong core.
  const renamedCore = path.join(tmp, 'renamed again');
  fs.renameSync(first, renamedCore);
  makeCore(first, 'B');
  check('links: never to another core that stands under the old name', linksTo(startLinks(renamedCore), renamedCore, 'A'));
  check('links: replacing one leaves the files of the folder it led to', marksOf(first) === 'B,B,B,B,B' && marksOf(renamedCore) === 'A,A,A,A,A');
  // A folder that this core no longer has is not taken from the other core.
  fs.renameSync(renamedCore, path.join(tmp, 'without public'));
  fs.rmSync(path.join(dashOf(path.join(tmp, 'without public')), 'public'), { recursive: true });
  makeCore(renamedCore, 'C');
  const without = startLinks(path.join(tmp, 'without public'));
  check('links: an old link without a folder of this core goes, its files stay', !fs.lstatSync(path.join(without, 'public'), { throwIfNoEntry: false }) && marksOf(renamedCore) === 'C,C,C,C,C');
  // What Dodd did not make stays, and the start names it.
  const blocked = path.join(tmp, 'blocked core');
  makeCore(blocked, 'D');
  const inTheWay = path.join(startLinks(blocked), 'lib');
  const elsewhere = path.join(tmp, 'my own folder');
  fs.mkdirSync(elsewhere);
  fs.writeFileSync(path.join(elsewhere, 'mine.txt'), 'mine');
  for (const [what, make, still] of [
    ['a real folder', () => fs.cpSync(elsewhere, inTheWay, { recursive: true }), () => fs.readFileSync(path.join(inTheWay, 'mine.txt'), 'utf8') === 'mine'],
    ['a file', () => fs.writeFileSync(inTheWay, 'mine'), () => fs.readFileSync(inTheWay, 'utf8') === 'mine'],
    ['a link to somewhere else', () => fs.symlinkSync(elsewhere, inTheWay, 'junction'), () => fs.readFileSync(path.join(inTheWay, 'mine.txt'), 'utf8') === 'mine'],
  ]) {
    fs.rmSync(inTheWay, { recursive: true, force: true });
    make();
    const why = throwsMsg(() => startLinks(blocked));
    check(`links: ${what} in the place of one is kept and named`, why?.startsWith(`${path.dirname(inTheWay)} is in the way: "lib"`) && still(), why);
  }

  // A copy that followed the links: every one is a real folder. One message, and it names the whole folder.
  const copied = path.join(tmp, 'copied core');
  makeCore(copied, 'E');
  const copy = startLinks(copied);
  for (const name of LINKED) {
    fs.unlinkSync(path.join(copy, name));
    fs.cpSync(path.join(dashOf(copied), name), path.join(copy, name), { recursive: true });
  }
  const whole = throwsMsg(() => startLinks(copied));
  check('links: after a copy the message names the whole folder, once', whole?.startsWith(`${copy} is in the way`) && whole.split(copy).length === 2 && whole.includes('move the whole folder away'), whole);
  fs.rmSync(copy, { recursive: true });
  check('links: and with that folder gone the start works', throwsMsg(() => startLinks(copied)) === null && linksTo(copy, copied, 'E'));

  // A link that the user made where the mirror writes: the start refuses, and nothing behind it changes.
  const mine = path.join(tmp, 'my files');
  const mineLeft = () => fs.readdirSync(mine).sort().join() === 'app,keep.txt,package.json' && fs.readFileSync(path.join(mine, 'keep.txt'), 'utf8') === 'mine'
    && fs.readdirSync(path.join(mine, 'app')).join() === 'mine.tsx' && fs.readFileSync(path.join(mine, 'package.json'), 'utf8') === 'mine';
  for (const [what, linkAt, leadsAt] of [
    ['the whole .next-launch folder', [], []],
    ['app in it', ['app'], ['app']],
    ['a folder inside app', ['app', 'sub'], ['app']],
    ['the config in it', ['next.config.mjs'], ['app']],
    // A file link needs a right that Windows does not give everybody.
    ...(process.platform === 'win32' ? [] : [['a file in it', ['package.json'], ['package.json']]]),
  ]) {
    const core = path.join(tmp, `linked ${what}`);
    makeCore(core, 'F');
    fs.mkdirSync(path.join(dashOf(core), 'app', 'sub'), { recursive: true });
    fs.writeFileSync(path.join(dashOf(core), 'app', 'sub', 'page.tsx'), 'dodd');
    fs.writeFileSync(path.join(dashOf(core), 'package.json'), '{}');
    fs.rmSync(mine, { recursive: true, force: true });
    fs.mkdirSync(path.join(mine, 'app'), { recursive: true });
    fs.writeFileSync(path.join(mine, 'app', 'mine.tsx'), 'mine');
    for (const name of ['keep.txt', 'package.json']) fs.writeFileSync(path.join(mine, name), 'mine');
    const at = path.join(dashOf(core), '.next-launch-4000', ...linkAt);
    if (linkAt.length) startLinks(core);
    fs.rmSync(at, { recursive: true, force: true });
    fs.symlinkSync(path.join(mine, ...leadsAt), at, leadsAt[0] === 'package.json' ? 'file' : 'junction');
    const why = throwsMsg(() => startLinks(core));
    check(`mirror: ${what} as a link refuses, and the files behind it stay`, why?.startsWith(`${at} is a link`) && mineLeft(), why ?? fs.readdirSync(mine, { recursive: true }));
    // The launcher asks again in the same process when the supervised start was refused.
    check(`mirror: ${what} as a link refuses a second time too`, throwsMsg(() => nextProject(dashOf(core), {}, 4000))?.startsWith(`${at} is a link`));
    closeNextProject(path.join(dashOf(core), '.next-launch-4000'));
  }

  // A running `next dev` restarts on a write of next.config.mjs, so a second start writes only what differs.
  const steady = path.join(tmp, 'steady core');
  makeCore(steady, 'G');
  const project = startLinks(steady);
  const [config, tsconfig] = ['next.config.mjs', 'tsconfig.json'].map((name) => path.join(project, name));
  const byNext = JSON.parse(fs.readFileSync(tsconfig, 'utf8'));
  Object.assign(byNext.compilerOptions, { allowJs: true, plugins: [{ name: 'next' }] });
  fs.writeFileSync(tsconfig, JSON.stringify(byNext, null, 2));
  const old = new Date('2020-01-01');
  for (const file of [config, tsconfig]) fs.utimesSync(file, old, old);
  const untouched = (file) => fs.statSync(file).mtimeMs === old.getTime();
  startLinks(steady);
  check('a second start writes neither next.config.mjs nor the tsconfig.json that Next added to', untouched(config) && untouched(tsconfig));
  closeNextProject(nextProject(dashOf(steady), { DODD_DIST_DIR: '.next-other' }, 4000));
  check('another DODD_DIST_DIR still arrives in both', [config, tsconfig].every((file) => !untouched(file) && fs.readFileSync(file, 'utf8').includes('../.next-other')));

  // Next does not watch the dashboard's own config behind the project's: a start has to pass a change on.
  for (const name of CONFIG_FILES) {
    startLinks(steady);
    fs.utimesSync(config, old, old);
    fs.writeFileSync(path.join(dashOf(steady), name), '// changed');
    startLinks(steady);
    check(`a change of the dashboard's ${name} reaches a running next dev`, !untouched(config));
  }

  // The list has every file of the dashboard that the real config reads, also those behind another one.
  const reads = new Set();
  const follow = (name) => {
    if (reads.has(name)) return;
    reads.add(name);
    const text = fs.readFileSync(path.join(dashOf(CORE), name), 'utf8');
    const next = name.endsWith('.json') ? [JSON.parse(text).extends].filter(Boolean).flat() : [...text.matchAll(/(?:from|import)\s*\(?\s*["'](\.[^"']+)["']/g)].map((m) => m[1]);
    for (const to of next) follow(path.posix.join(path.posix.dirname(name), to));
  };
  for (const name of ['next.config.mjs', 'tsconfig.json']) follow(name);
  check('the list of files behind the config is whole', [...reads].sort().join() === [...CONFIG_FILES].sort().join(), [...reads]);

  // Two starts copy the same file: Windows answers "busy" to one of them for a moment.
  const both = path.join(tmp, 'copied at once');
  makeCore(both, 'H');
  fs.mkdirSync(path.join(dashOf(both), 'app'), { recursive: true });
  fs.writeFileSync(path.join(dashOf(both), 'app', 'page.tsx'), 'new');
  const { copyFileSync } = fs;
  const copyBusy = (times) => {
    let left = times;
    fs.copyFileSync = (...args) => { if (left-- > 0) throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' }); return copyFileSync(...args); };
    try { return throwsMsg(() => startLinks(both)); } finally { fs.copyFileSync = copyFileSync; }
  };
  const mirrored = path.join(dashOf(both), '.next-launch-4000', 'app', 'page.tsx');
  check('two starts: a file that the other one is copying is tried again', copyBusy(3) === null && fs.readFileSync(mirrored, 'utf8') === 'new');
  fs.writeFileSync(mirrored, 'old');
  check('two starts: a file that stays busy still stops the start', copyBusy(1000)?.includes('EBUSY') === true);

  // The same with the answers of Windows, on every system: a junction reads as an absolute path, at times with
  // \\?\ before it or a backslash after it; unlink removes a junction and refuses a real folder.
  const WIN = String.raw`C:\org\new name\apps\control-plane\lib`;
  const AT = String.raw`C:\org\new name\apps\control-plane\.next-launch-4000\lib`;
  const OLD = String.raw`C:\org\dodd-core\apps\control-plane\lib`;
  const fail = (code) => { throw Object.assign(new Error(code), { code }); };
  const plain = (p) => p.replace(/^\\\\\?\\/, '').replace(/\\$/, '').toLowerCase();
  const windows = (folders, junctions, { before = {} } = {}) => {
    const dirs = new Set(folders.map(plain));
    const links = new Map(Object.entries(junctions).map(([k, v]) => [plain(k), v]));
    const log = [];
    const real = (p) => (links.has(plain(p)) ? real(links.get(plain(p))) : dirs.has(plain(p)) ? plain(p) : fail('ENOENT'));
    const act = (name, fn) => (...args) => { log.push(name); before[name]?.({ links, dirs, log }); return fn(...args); };
    return { log, links, dirs, io: {
      existsSync: (p) => { try { real(p); return true; } catch { return false; } },
      lstatSync: (p) => (links.has(plain(p)) || dirs.has(plain(p)) ? { isSymbolicLink: () => links.has(plain(p)) } : undefined),
      readlinkSync: act('readlink', (p) => links.get(plain(p)) ?? fail(dirs.has(plain(p)) ? 'EINVAL' : 'ENOENT')),
      realpathSync: { native: real },
      unlinkSync: act('unlink', (p) => (links.delete(plain(p)) ? undefined : fail(dirs.has(plain(p)) ? 'EPERM' : 'ENOENT'))),
      symlinkSync: act('symlink', (to, p, type) => { if (type !== 'junction') fail('EPERM'); if (links.has(plain(p)) || dirs.has(plain(p))) fail('EEXIST'); links.set(plain(p), `${to}\\`); }),
    } };
  };
  const winLink = (w) => { const why = throwsMsg(() => linkFolder(WIN, AT, w.io)); return { why, to: w.links.get(plain(AT)), log: w.log.join() }; };
  for (const [what, spelled] of [['a plain path', OLD], ['a backslash at the end', `${OLD}\\`], ['the prefix \\\\?\\', `\\\\?\\${OLD}\\`]]) {
    const gone = winLink(windows([WIN], { [AT]: spelled }));
    check(`junctions: one to a folder that is gone is made anew (${what})`, gone.why === null && plain(gone.to) === plain(WIN) && gone.log === 'readlink,unlink,symlink', gone);
    const wrong = windows([WIN, OLD], { [AT]: spelled });
    const other = winLink(wrong);
    check(`junctions: one to another core is made anew, that core stays (${what})`, other.why === null && plain(other.to) === plain(WIN) && wrong.dirs.has(plain(OLD)), other);
    const right = winLink(windows([WIN], { [AT]: spelled.replace('dodd-core', 'new name') }));
    check(`junctions: a right one is left alone (${what})`, right.why === null && right.log === '', right);
  }
  const folder = windows([WIN, AT], {});
  const refused = winLink(folder);
  check('junctions: a real folder in the way is kept and named', refused.why?.startsWith(`${AT.slice(0, -4)} is in the way: "lib"`) && folder.dirs.has(plain(AT)) && refused.log === '', refused);
  // Windows makes a junction in two steps: for a moment there is a real, empty folder.
  const half = windows([WIN, AT], {});
  const lstat = half.io.lstatSync;
  let looks = 0;
  half.io.lstatSync = (p) => { if (++looks === 4) { half.dirs.delete(plain(AT)); half.links.set(plain(AT), WIN); } return lstat(p); };
  const finished = winLink(half);
  check('two starts: a junction that is half made is looked at again', finished.why === null && finished.log === '' && looks === 4, finished);
  for (const code of ['EPERM', 'EBUSY', 'EACCES', 'UNKNOWN']) {
    for (const step of ['readlink', 'unlink', 'symlink']) {
      let left = 3;
      const busy = winLink(windows([WIN], { ...(step === 'symlink' ? {} : { [AT]: OLD }) }, { before: { [step]: () => { if (left-- > 0) fail(code); } } }));
      check(`two starts: ${code} at ${step} is tried again`, busy.why === null && plain(busy.to ?? '') === plain(WIN), busy);
    }
  }
  const stuck = windows([WIN], {}, { before: { symlink: () => fail('EPERM') } });
  const gaveUp = winLink(stuck);
  check('two starts: what stays busy ends with its error after 20 tries', gaveUp.why === 'EPERM' && stuck.log.length === 20, gaveUp);
  // Busy while it is looked where a right link leads: the link stays.
  const right = windows([WIN], { [AT]: WIN });
  const native = right.io.realpathSync.native;
  let deny = 3;
  right.io.realpathSync = { native: (p) => { if (deny-- > 0) fail('EBUSY'); return native(p); } };
  const stayed = winLink(right);
  check('two starts: a right link is not removed because it was busy', stayed.why === null && stayed.log === '', stayed);
  // Two starts at once: the other one is faster at each step.
  let once = true;
  const quick = (change) => (state) => { if (once) { once = false; change(state); } };
  const removed = winLink(windows([WIN], { [AT]: OLD }, { before: { unlink: quick(({ links }) => links.delete(plain(AT))) } }));
  check('two starts: the other one removed the old link first', removed.why === null && plain(removed.to) === plain(WIN), removed);
  once = true;
  const made = winLink(windows([WIN], {}, { before: { symlink: quick(({ links }) => links.set(plain(AT), WIN)) } }));
  check('two starts: the other one made the new link first', made.why === null && made.to === WIN, made);

  // The supervised web role, both modes.
  // Node's arguments that end it with its launcher stand first; the rest is Next's.
  const next = (role) => (role && WEB_END.args.every((arg, i) => role.args[i] === arg) && role.env.DODD_ENDS_WITH_LAUNCHER === '1' ? role.args.slice(WEB_END.args.length) : []);
  const roleOf = (dist, coreRoot) => productionRoles({ coreRoot, workspace: path.join(tmp, 'ws'), dashboardEnv: { DODD_SCHEDULER: '0', DODD_DIST_DIR: '.next-custom' }, helperEnv: {}, port: 4000, dist })[0].build();
  const artRole = roleOf('artifact', artifact);
  check('supervised artifact: web runs next start', next(artRole)[1] === 'start' && artRole.cwd === artDash, artRole.args);
  check('supervised artifact: web serves the shipped .next', artRole.env.DODD_DIST_DIR === '.next' && artRole.env.DODD_SCHEDULER === '0' && artRole.env.PORT === '4000');
  const srcRole = productionRoles({ coreRoot: source, workspace: path.join(tmp, 'ws'), dashboardEnv: { DODD_SCHEDULER: '0' }, helperEnv: {}, port: 38472 })[0].build();
  check('supervised source: web runs next dev by default', next(srcRole)[1] === 'dev' && srcRole.cwd === path.join(source, 'apps', 'control-plane'), srcRole.args);
  // startSupervised decides the mode from the core folder and hands it to the web role.
  const startedRoles = async (coreRoot) => {
    let roles = null;
    await startSupervised({ coreRoot, dashboardEnv: { DODD_HOME: path.join(tmp, 'ws'), DODD_SCHEDULER: '0', DODD_MCP_HTTP: '0' }, helperEnv: {}, port: 4000, echo: () => {}, signals: null,
      create: (opts) => { roles = opts.roles; throw new Error('fixture: no supervisor'); } });
    return roles?.find((r) => r.name === 'web')?.build();
  };
  const supArt = await startedRoles(artifact);
  check('startSupervised on an artifact core: web runs next start on .next', next(supArt)[1] === 'start' && supArt?.env.DODD_DIST_DIR === '.next' && supArt?.env.DODD_CORE_DIST === 'artifact', supArt?.args);
  const supSrc = await startedRoles(source);
  check('startSupervised on a source core: web runs next dev', next(supSrc)[1] === 'dev' && supSrc?.env.DODD_CORE_DIST === 'source', supSrc?.args);

  // /api/health reports how the core was delivered.
  const self = { pid: 1, uptimeMs: 1 };
  check('health: dist artifact', buildHealthReport({ self, dist: 'artifact' }).dist === 'artifact');
  check('health: dist source', buildHealthReport({ self, dist: 'source' }).dist === 'source');
  check('health: no core folder, no dist', buildHealthReport({ self }).dist === null);
  check('health: an unknown dist value never leaves', buildHealthReport({ self, dist: 'C:\\some\\path' }).dist === null);
  const ws = path.join(tmp, 'ws');
  fs.mkdirSync(ws, { recursive: true });
  const health = async (coreRoot) => (await collectHealth({ workspace: ws, coreRoot, dashboardDir: path.join(coreRoot, 'apps', 'control-plane'), version: '1.2.3', embedded: null, mcpPort: 9, scope: 'web' })).dist;
  check('health: collected from an artifact core', (await health(artifact)) === 'artifact');
  check('health: collected from a source core', (await health(source)) === 'source');
  const launched = (await collectHealth({ workspace: ws, coreRoot: source, dashboardDir: path.join(source, 'apps', 'control-plane'), version: '1.2.3', embedded: null, mcpPort: 9, scope: 'web', env: { DODD_CORE_DIST: 'artifact' } })).dist;
  check('health: the launcher\'s decision (DODD_CORE_DIST) wins', launched === 'artifact');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(`start-dashboard selftest: ${passed} passed, ${failed} failed`);
// On Windows Node does not end by itself after a watched folder (nextProject) was closed and removed.
process.exit(failed ? 1 : 0);
