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
import { nextBin, nextWebCommand } from './lib/next-project.mjs';
import { productionRoles, startSupervised } from './lib/supervised-start.mjs';
import { artifactStartProblem } from './lib/doctor-artifact.mjs';
import { MANIFEST_FILE, RECEIPT_FILE, sha256File } from './lib/release-artifact.mjs';
import { ensureNativeRecorded } from './lib/native-repair.mjs';
import { runPnpm } from './lib/pnpm.mjs';
import { RELEASE_MANIFEST, coreDist, strayManifest } from '../../packages/core-lib/src/core-dist.mjs';
import { buildHealthReport, collectHealth } from '../../packages/core-lib/src/service-health.mjs';

// The caller's own DODD_* switches (a port, a workspace, a job) must not steer what is tested here.
for (const k of Object.keys(process.env)) if (k.startsWith('DODD_') && !k.startsWith('DODD_SELFTEST_')) delete process.env[k];

const CORE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
let passed = 0;
let failed = 0;
function check(name, ok, detail) {
  if (ok) passed++;
  else {
    failed++;
    console.log(`FAIL ${name}${detail === undefined ? '' : `\n     ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`}`);
  }
}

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

  // The supervised web role, both modes.
  const roleOf = (dist, coreRoot) => productionRoles({ coreRoot, workspace: path.join(tmp, 'ws'), dashboardEnv: { DODD_SCHEDULER: '0', DODD_DIST_DIR: '.next-custom' }, helperEnv: {}, port: 4000, dist })[0].build();
  const artRole = roleOf('artifact', artifact);
  check('supervised artifact: web runs next start', artRole.args[1] === 'start' && artRole.cwd === artDash, artRole.args);
  check('supervised artifact: web serves the shipped .next', artRole.env.DODD_DIST_DIR === '.next' && artRole.env.DODD_SCHEDULER === '0' && artRole.env.PORT === '4000');
  const srcRole = productionRoles({ coreRoot: source, workspace: path.join(tmp, 'ws'), dashboardEnv: { DODD_SCHEDULER: '0' }, helperEnv: {}, port: 38472 })[0].build();
  check('supervised source: web runs next dev by default', srcRole.args[1] === 'dev' && srcRole.cwd === path.join(source, 'apps', 'control-plane'), srcRole.args);
  // startSupervised decides the mode from the core folder and hands it to the web role.
  const startedRoles = async (coreRoot) => {
    let roles = null;
    await startSupervised({ coreRoot, dashboardEnv: { DODD_HOME: path.join(tmp, 'ws'), DODD_SCHEDULER: '0', DODD_MCP_HTTP: '0' }, helperEnv: {}, port: 4000, echo: () => {}, signals: null,
      create: (opts) => { roles = opts.roles; throw new Error('fixture: no supervisor'); } });
    return roles?.find((r) => r.name === 'web')?.build();
  };
  const supArt = await startedRoles(artifact);
  check('startSupervised on an artifact core: web runs next start on .next', supArt?.args[1] === 'start' && supArt?.env.DODD_DIST_DIR === '.next' && supArt?.env.DODD_CORE_DIST === 'artifact', supArt?.args);
  const supSrc = await startedRoles(source);
  check('startSupervised on a source core: web runs next dev', supSrc?.args[1] === 'dev' && supSrc?.env.DODD_CORE_DIST === 'source', supSrc?.args);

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
if (failed) process.exit(1);
