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
import { nextWebCommand } from './lib/next-project.mjs';
import { productionRoles } from './lib/supervised-start.mjs';
import { MANIFEST_FILE } from './lib/release-artifact.mjs';
import { RELEASE_MANIFEST, coreDist } from '../../packages/core-lib/src/core-dist.mjs';
import { buildHealthReport, collectHealth } from '../../packages/core-lib/src/service-health.mjs';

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

  // prepareStartup, both modes, with recording runners.
  const prepare = (root, pnpmStatus = 0) => {
    const calls = [];
    const env = { PATH: process.env.PATH ?? '', DODD_MCP_BRIDGE_TOKEN: 'fixture-token', DODD_FIXTURE: 'kept' };
    let error = null;
    let res = null;
    try {
      res = prepareStartup({
        env, root, dashboard: path.join(root, 'apps', 'control-plane'),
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

  const art = prepare(artifact, 3);
  check('artifact: no pnpm install (even when pnpm would fail)', !art.calls.some((c) => c.tool === 'pnpm') && !art.error, art.calls);
  check('artifact: ensure-native still runs in the core folder', art.calls.length === 1 && art.calls[0].script === 'ensure-native.mjs' && art.calls[0].cwd === artifact, art.calls);
  check('artifact: ensure-native never sees bridge credentials', !('DODD_MCP_BRIDGE_TOKEN' in art.calls[0].env));
  check('artifact: reports dist artifact', art.res?.dist === 'artifact');

  // The Next command and its dist folder.
  check('source runs next dev, artifact next start', nextDashboardArgs(4000)[0] === 'dev' && nextDashboardArgs(4000, 'artifact')[0] === 'start');
  check('both bind loopback on the chosen port', JSON.stringify(nextDashboardArgs(4000, 'artifact').slice(1)) === '["-H","127.0.0.1","-p","4000"]');
  check('source: a selected port gets its own dist folder', dashboardEnvironment({}, 4000).DODD_DIST_DIR === '.next-port-4000');
  check('artifact: the shipped .next on a selected port', dashboardEnvironment({}, 4000, 'artifact').DODD_DIST_DIR === '.next');
  check('artifact: the shipped .next over an inherited dist folder', dashboardEnvironment({ DODD_DIST_DIR: '.next-port-4000' }, 4000, 'artifact').DODD_DIST_DIR === '.next');
  check('artifact: the port is still passed on', dashboardEnvironment({}, 4000, 'artifact').PORT === '4000' && dashboardEnvironment({}, 4000, 'artifact').DODD_DASHBOARD_PORT === '4000');

  const artDash = path.join(artifact, 'apps', 'control-plane');
  const web = nextWebCommand(artDash, dashboardEnvironment({}, 4000, 'artifact'), 4000, 'artifact');
  check('artifact: next start from the dashboard folder itself', web.cwd === artDash && web.args[1] === 'start' && web.command === process.execPath, web);
  check('artifact: no Next found, the dashboard path is named (the start fails loudly)', web.args[0] === path.join(artDash, 'node_modules', 'next', 'dist', 'bin', 'next'));
  // A release artifact's install is hoisted: Next sits in the core's root node_modules, not the dashboard's.
  const hoisted = path.join(artifact, 'node_modules', 'next');
  fs.mkdirSync(path.join(hoisted, 'dist', 'bin'), { recursive: true });
  fs.writeFileSync(path.join(hoisted, 'package.json'), '{"name":"next","version":"0.0.0"}\n');
  fs.writeFileSync(path.join(hoisted, 'dist', 'bin', 'next'), '');
  fs.writeFileSync(path.join(artDash, 'package.json'), '{"name":"@dodd/control-plane"}\n');
  const hoistedWeb = nextWebCommand(artDash, {}, 4000, 'artifact');
  check('artifact: the hoisted Next in the core root is found', hoistedWeb.args[0] === path.join(hoisted, 'dist', 'bin', 'next'), hoistedWeb.args[0]);
  check('source: Next stays the dashboard-local one', nextWebCommand(path.join(source, 'apps', 'control-plane'), {}, 38472).args[0] === path.join(source, 'apps', 'control-plane', 'node_modules', 'next', 'dist', 'bin', 'next'));
  check('artifact: no private project mirror on a selected port', !fs.readdirSync(artDash).some((n) => n.startsWith('.next-launch-')), fs.readdirSync(artDash));

  // The supervised web role, both modes.
  const roleOf = (dist, coreRoot) => productionRoles({ coreRoot, workspace: path.join(tmp, 'ws'), dashboardEnv: { DODD_SCHEDULER: '0', DODD_DIST_DIR: '.next-custom' }, helperEnv: {}, port: 4000, dist })[0].build();
  const artRole = roleOf('artifact', artifact);
  check('supervised artifact: web runs next start', artRole.args[1] === 'start' && artRole.cwd === artDash, artRole.args);
  check('supervised artifact: web serves the shipped .next', artRole.env.DODD_DIST_DIR === '.next' && artRole.env.DODD_SCHEDULER === '0' && artRole.env.PORT === '4000');
  const srcRole = productionRoles({ coreRoot: source, workspace: path.join(tmp, 'ws'), dashboardEnv: { DODD_SCHEDULER: '0' }, helperEnv: {}, port: 38472 })[0].build();
  check('supervised source: web runs next dev by default', srcRole.args[1] === 'dev' && srcRole.cwd === path.join(source, 'apps', 'control-plane'), srcRole.args);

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
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(`start-dashboard selftest: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
