// node ops/scripts/dodd.selftest.mjs
// The shared action entry point's public planning and adapter contract.
import './setting-names.selftest.mjs'; // CI runs this file; the import runs that test with it.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { launchStrategy } from './lib/launch-strategy.mjs';
import { adapterAction } from './adapter-action.mjs';
import { available, hostTools, windowsConsoleLaunch } from './lib/action-runtime.mjs';
import { windowsPowerShell } from '../../packages/core-lib/src/program-paths.mjs';
import { flipLink } from './lib/versions.mjs';
import { freePort } from './lib/free-port.mjs';
import { holdsSecret } from '../../packages/core-lib/src/child-process.mjs';
import { classifyPackFolder, installedIdentity } from '../../packages/core-lib/src/pack-gate.mjs';

// The caller's own DODD_* switches (a port, a workspace, a job) must not steer what is tested here.
for (const k of Object.keys(process.env)) if (k.startsWith('DODD_') && !k.startsWith('DODD_SELFTEST_')) delete process.env[k];

const root = fileURLToPath(new URL('../../', import.meta.url));
const entry = path.join(root, 'ops', 'scripts', 'dodd.mjs');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dodd-action-'));
const ws = path.join(tmp, 'workspace with spaces');
const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
write(path.join(ws, 'dodd.config.yaml'), 'instance:\n  name: fixture\n  kind: personal\n');
// In a process of its own: it changes the folder and the environment it runs in.
assert.equal(spawnSync(process.execPath, [path.join(root, 'ops/scripts/command-options.selftest.mjs')], { stdio: 'inherit' }).status, 0, 'command-options.selftest.mjs');

function cli(...args) {
  return spawnSync(process.execPath, [entry, ...args], { cwd: tmp, encoding: 'utf8', env: { ...process.env, DODD_HOME: '', DODD_NO_BROWSER: '1' } });
}
function jsonPlan(...args) {
  const result = cli(...args, '--plan', '--json', '--core', root, '--ws', ws);
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

// A stale shell must neither select a workspace nor override an explicit one.
function startPlan(env, ...args) {
  const base = { ...process.env, DODD_NO_BROWSER: '1' };
  delete base.DODD_HOME;
  return spawnSync(process.execPath, [entry, 'start', '--plan', '--json', '--core', root, ...args],
    { cwd: tmp, encoding: 'utf8', env: { ...base, ...env } });
}
const stale = startPlan({ JARVIS_HOME: ws });
assert.equal(stale.status, 2);
assert.match(stale.stdout + stale.stderr, /workspace-required/);
const missing = path.join(tmp, 'missing');
assert.equal(startPlan({ DODD_HOME: ws, JARVIS_HOME: missing }).status, 0);
assert.equal(startPlan({ DODD_HOME: missing, JARVIS_HOME: missing }, '--ws', ws).status, 0);

const plan = jsonPlan('versions', 'status');
assert.equal(plan.action, 'versions');
assert.equal(plan.status, 'ready');
assert.match(plan.platform, /^(win32|linux|darwin)$/);
assert.match(plan.arch, /^(x64|arm64)$/);
assert.ok(plan.prerequisites.some(p => p.name === 'backend' && p.available));
const literal = cli('versions', 'status', '--plan', '--json', '--core', root, '--ws', ws, '--', '--literal', '$(echo should-not-run)');
assert.equal(literal.status, 0, literal.stderr);
assert.equal(cli('definitely-unknown', '--plan', '--json', '--core', root, '--ws', ws).status, 2);
// setup makes the workspace: a --ws that does not exist yet is fine (setup.selftest.mjs covers the rest).
const setupPlan = cli('setup', '--plan', '--json', '--core', root, '--ws', path.join(tmp, 'not yet'));
assert.equal(setupPlan.status, 0, setupPlan.stderr);
assert.equal(JSON.parse(setupPlan.stdout).strategy, 'setup');

write(path.join(ws, 'start.sh'), '#!/bin/sh\ncustom launcher\n');
const custom = cli('start', '--plan', '--json', '--core', root, '--ws', ws);
assert.equal(custom.status, 2);
assert.match(custom.stdout + custom.stderr, /custom-launcher-use-workspace-shim/);
fs.rmSync(path.join(ws, 'start.sh'));

// A launcher that is not Dodd's: the code as before, and a sentence that never costs somebody their changes. Each of the
// four counts on every system. Programs get the sentence as `reason`, inside JSON that still parses.
for (const name of ['start.bat', 'start.sh', 'open.bat', 'open.sh']) {
  const file = path.join(ws, name), own = fs.readFileSync(path.join(root, 'templates/workspace', name), 'utf8').replace(/\r\n/g, '\n');
  const sentence = (text) => text.includes(`${file} is not a launcher that this Dodd knows`) && text.includes('rename it, which keeps your changes') && text.includes(path.join('templates', 'workspace', name));
  const edited = own + 'echo mine\n';
  write(file, edited);
  for (const action of name.startsWith('start') ? ['start', 'status', 'stop'] : ['status']) {
    const r = cli(action, '--core', root, '--ws', ws);
    assert.equal(r.status, 2, r.stderr);
    assert.match(r.stderr, /"code": "custom-launcher-use-workspace-shim"/);
    assert.ok(sentence(r.stderr.slice(r.stderr.lastIndexOf('}'))), `${action} says it for a person: ${r.stderr}`);
  }
  for (const args of [['status', '--json'], ['start', '--plan', '--json']]) {
    const r = cli(...args, '--core', root, '--ws', ws), report = JSON.parse(r.stdout || r.stderr);
    assert.ok(r.status === 2 && report.code === 'custom-launcher-use-workspace-shim' && sentence(report.reason), JSON.stringify(report));
  }
  assert.equal(fs.readFileSync(file, 'utf8'), edited, 'it is left as it is');
  // Line ends and blank lines at the end are no edit.
  for (const text of [own, own.replace(/\n/g, '\r\n'), own + '\n\n']) { write(file, text); assert.equal(jsonPlan('start').strategy, 'standard'); }
  fs.rmSync(file); // and a missing one is none
  fs.mkdirSync(file); // cannot be read as a file, on every system
  const unread = cli('status', '--core', root, '--ws', ws);
  assert.ok(unread.status === 2 && unread.stderr.includes(`Dodd can't read the launcher ${file} (`) && !unread.stderr.includes('edited'), unread.stderr);
  fs.rmdirSync(file);
}

// A release artifact (dodd-release.json at the core's root) starts without pnpm; a source tree still needs it.
const artifactCore = path.join(tmp, 'artifact core');
for (const f of ['apps/control-plane/stop-running.mjs', 'apps/control-plane/stop-running.ps1', 'ops/scripts/start-dashboard.mjs']) write(path.join(artifactCore, f), '');
write(path.join(artifactCore, 'package.json'), '{"name":"fixture","version":"0.0.0","packageManager":"pnpm@9.15.0"}');
const startNeeds = () => JSON.parse(cli('start', '--plan', '--json', '--core', artifactCore, '--ws', ws).stdout).prerequisites.map(p => p.name);
assert.ok(startNeeds().includes('pnpm'), 'a source tree needs pnpm to start');
write(path.join(artifactCore, 'dodd-release.json'), '{}\n');
assert.ok(!startNeeds().includes('pnpm'), 'a release artifact starts without pnpm');

// An updater is an unrelated helper, not the credential-owning dashboard child.
const updateWs = path.join(tmp, 'update workspace');
const fakeCore = path.join(tmp, 'updater core');
write(path.join(updateWs, 'dodd.config.yaml'), 'instance:\n  kind: personal\n');
for (const name of ['start.sh', 'start.bat']) {
  write(path.join(updateWs, name), fs.readFileSync(path.join(root, 'templates/workspace', name), 'utf8'));
  fs.chmodSync(path.join(updateWs, name), 0o755);
}
write(path.join(fakeCore, 'package.json'), '{"name":"fixture","version":"0.0.0","packageManager":"pnpm@9.15.0"}');
const credentialKeys = ['DODD_MCP_BRIDGE_TOKEN', 'DODD_MCP_BRIDGE_HEADERS', 'JARVIS_MCP_BRIDGE_TOKEN', 'JARVIS_MCP_BRIDGE_HEADERS'];
const probeBin = path.join(tmp, 'probe-bin');
// Windows PowerShell has a full path: it needs no stand-in.
for (const name of hostTools(process.platform, process.arch).stop.filter((n) => !path.isAbsolute(n))) {
  write(path.join(probeBin, name), '#!/bin/sh\nexit 0\n');
  fs.chmodSync(path.join(probeBin, name), 0o755);
}
write(path.join(fakeCore, 'ops/scripts/update.mjs'), `console.log(JSON.stringify({ bridge: ${JSON.stringify(credentialKeys)}.some(k => Object.hasOwn(process.env, k)), ordinary: process.env.DODD_FIXTURE_MARKER === 'kept' }));`);
const updated = spawnSync(process.execPath, [entry, 'update', '--core', fakeCore, '--ws', updateWs], {
  cwd: tmp, encoding: 'utf8', env: { ...process.env, DODD_HOME: '', DODD_NO_BROWSER: '1', DODD_FIXTURE_MARKER: 'kept',
    PATH: probeBin + path.delimiter + (process.env.PATH ?? process.env.Path ?? ''),
    ...Object.fromEntries(credentialKeys.map(key => [key, 'fixture-value'])) },
});
assert.equal(updated.status, 0, updated.stderr);
assert.deepEqual(JSON.parse(updated.stdout), { bridge: false, ordinary: true });

// A release artifact core: `dodd update` reaches its updater (update.mjs -> upgrade.mjs, the artifact path;
// update-acceptance.mjs --artifacts runs that chain for real) without pnpm or git, and passes --from on.
// `dodd rollback` is versions.mjs rollback for the workspace: a preview unless --yes, which it never adds.
const echo = "console.log(JSON.stringify(process.argv.slice(2)));\n";
write(path.join(artifactCore, 'ops/scripts/update.mjs'), echo);
write(path.join(artifactCore, 'ops/scripts/versions.mjs'), echo);
// PATH holds only the stub stop tools: no pnpm and no git (a Node-only install from a release artifact).
const bareEnv = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toUpperCase() !== 'PATH'));
const viaCli = (...a) => spawnSync(process.execPath, [entry, ...a, '--core', artifactCore, '--ws', updateWs], {
  cwd: tmp, encoding: 'utf8', env: { ...bareEnv, DODD_HOME: '', DODD_NO_BROWSER: '1', DODD_DASHBOARD_PORT: '45999', PATH: probeBin },
});
assert.equal(spawnSync('git', ['--version'], { env: { ...bareEnv, PATH: probeBin } }).status === 0, false, 'the bare PATH has no git');
const artifactPlan = JSON.parse(viaCli('update', '--plan', '--json').stdout);
assert.equal(artifactPlan.status, 'ready', JSON.stringify(artifactPlan));
assert.ok(!artifactPlan.prerequisites.some(p => ['pnpm', 'git'].includes(p.name)), 'an artifact core updates without pnpm or git');
const artifactRun = viaCli('update', '--from', path.join(tmp, 'downloads'));
assert.equal(artifactRun.status, 0, artifactRun.stderr);
const forwarded = JSON.parse(artifactRun.stdout);
assert.deepEqual(forwarded.slice(forwarded.indexOf('--from'), forwarded.indexOf('--from') + 2), ['--from', path.join(tmp, 'downloads')]);
assert.ok(forwarded.includes('--ws') && forwarded.includes('--core'), forwarded.join(' '));
const back = viaCli('rollback');
assert.equal(back.status, 0, back.stderr);
assert.deepEqual(JSON.parse(back.stdout), ['rollback', '--ws', updateWs, '--port', '45999'], 'rollback forwards to versions.mjs rollback for the workspace, without --yes');
assert.deepEqual(JSON.parse(viaCli('rollback', '--yes').stdout), ['rollback', '--ws', updateWs, '--port', '45999', '--yes'], 'the owner\'s --yes is forwarded as given');
// The port is parsed once and passed on once: --port=N and --port N both win over DODD_DASHBOARD_PORT.
assert.deepEqual(JSON.parse(viaCli('rollback', '--port=40001').stdout), ['rollback', '--ws', updateWs, '--port', '40001'], '--port=N reaches versions.mjs as its --port');
// (dodd's own options first: what follows -- is passed on literally.)
const viaCliLead = (action, ...a) => spawnSync(process.execPath, [entry, action, '--core', artifactCore, '--ws', updateWs, ...a], { cwd: tmp, encoding: 'utf8', env: { ...bareEnv, DODD_HOME: '', DODD_DASHBOARD_PORT: '45999', PATH: probeBin } });
assert.deepEqual(JSON.parse(viaCliLead('rollback', '--', '--port', '40002', '--yes').stdout), ['rollback', '--ws', updateWs, '--port', '40002', '--', '--yes'], '--port N wins over DODD_DASHBOARD_PORT, once');
// Another workspace after -- is refused: the resolved one (checked for staging) is the only one.
const otherWs = viaCliLead('rollback', '--', '--ws', path.join(tmp, 'elsewhere'), '--yes');
assert.notEqual(otherWs.status, 0);
assert.match(otherWs.stdout + otherWs.stderr, /invalid-rollback-arguments/, 'a --ws for rollback is refused');
assert.equal(JSON.parse(viaCli('rollback', '--plan', '--json').stdout).strategy, 'versions');
const noWs = spawnSync(process.execPath, [entry, 'rollback', '--plan', '--json', '--core', artifactCore], { cwd: tmp, encoding: 'utf8', env: { ...process.env, DODD_HOME: '' } });
assert.match(noWs.stdout + noWs.stderr, /workspace-required/, 'rollback needs the workspace whose selection it restores');

// `sync` without a program, or with an unknown one, says in a sentence what to type; it runs no sync script.
for (const [args, unknown] of [[['sync'], null], [['sync', 'cursor'], 'cursor']]) {
  const r = viaCli(...args);
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.equal(r.stdout, '', 'nothing ran');
  assert.throws(() => JSON.parse(r.stderr), 'a sentence for a person, not a report');
  for (const host of ['claude-code', 'codex', 'antigravity']) assert.ok(r.stderr.includes(`dodd sync ${host}`), r.stderr);
  if (unknown) assert.ok(r.stderr.includes(`"${unknown}"`), r.stderr);
}
assert.equal(JSON.parse(viaCli('sync', '--plan', '--json').stderr || viaCli('sync', '--plan', '--json').stdout).code, 'unsupported-harness-mode', 'a program reads --plan --json as before');

// `dodd stop`: the stop half of start (stop-running.mjs for this workspace and port), with no pnpm, no build and no
// extra arguments. A dashboard on another port gets its own MCP port (the dashboard port + 2) unless DODD_MCP_PORT is set.
const stopPlan = jsonPlan('stop');
assert.equal(stopPlan.action, 'stop');
assert.equal(stopPlan.status, 'ready', JSON.stringify(stopPlan));
assert.ok(stopPlan.prerequisites.some(p => p.name === 'dashboard-stopper' && p.available));
assert.ok(!stopPlan.prerequisites.some(p => ['pnpm', 'git', 'dashboard-preparation'].includes(p.name)), 'stop needs no pnpm, git or build');
const extraStop = cli('stop', 'extra', '--plan', '--json', '--core', root, '--ws', ws);
assert.match(extraStop.stdout + extraStop.stderr, /invalid-start-arguments/);
const stopSeen = path.join(tmp, 'stop-seen.json');
write(path.join(artifactCore, 'apps/control-plane/stop-running.mjs'), `import fs from 'node:fs'; fs.writeFileSync(${JSON.stringify(stopSeen)}, JSON.stringify({ argv: process.argv.slice(2), mcp: process.env.DODD_MCP_PORT ?? null }));\n`);
const idlePort = await freePort();
// Nothing listens: the stopper never runs (it would stop pack services a dashboard elsewhere still uses).
const idle = viaCli('stop', '--port', String(idlePort));
assert.equal(idle.status, 0, idle.stderr);
assert.ok(!fs.existsSync(stopSeen), 'stop-running does not run for a port nothing listens on');
assert.match(idle.stdout, new RegExp(`Nothing listens on port ${idlePort}: no dashboard to stop`));
// Something listens: the stopper runs for this workspace and port, with the MCP port derived from it.
const held = net.createServer();
await new Promise(resolve => held.listen(idlePort, '127.0.0.1', resolve));
const stopped = await new Promise(resolve => { const c = spawn(process.execPath, [entry, 'stop', '--port', String(idlePort), '--core', artifactCore, '--ws', updateWs], {
  cwd: tmp, env: { ...bareEnv, DODD_HOME: '', DODD_NO_BROWSER: '1', DODD_DASHBOARD_PORT: '45999', PATH: probeBin } }); let out = ''; c.stdout.on('data', d => { out += d; }); c.on('close', status => resolve({ status, stdout: out })); });
await new Promise(resolve => held.close(resolve));
assert.equal(stopped.status, 0, stopped.stdout);
assert.deepEqual(JSON.parse(fs.readFileSync(stopSeen, 'utf8')), { argv: ['--port', String(idlePort), '--ws', updateWs], mcp: String(idlePort + 2) });
assert.match(stopped.stdout, new RegExp(`Stopped the Dodd dashboard on port ${idlePort}`));
assert.equal(JSON.parse(viaCli('start', '--plan', '--json').stdout).mcpPort, 46001, 'DODD_DASHBOARD_PORT 45999 derives MCP port 46001');
const explicitMcp = spawnSync(process.execPath, [entry, 'start', '--plan', '--json', '--core', artifactCore, '--ws', updateWs], {
  cwd: tmp, encoding: 'utf8', env: { ...bareEnv, DODD_HOME: '', DODD_NO_BROWSER: '1', DODD_DASHBOARD_PORT: '45999', DODD_MCP_PORT: '41234', PATH: probeBin } });
assert.equal(JSON.parse(explicitMcp.stdout).mcpPort, 41234, 'an explicit DODD_MCP_PORT wins');
const planWith = (extra) => JSON.parse(spawnSync(process.execPath, [entry, 'start', '--plan', '--json', '--core', artifactCore, '--ws', updateWs], {
  cwd: tmp, encoding: 'utf8', env: { ...bareEnv, DODD_HOME: '', DODD_NO_BROWSER: '1', PATH: probeBin, ...extra } }).stdout);
assert.equal(planWith({ DODD_DASHBOARD_PORT: '48572', DODD_MCP_PORT: '48474', DODD_MCP_PORT_FOR: '48472' }).mcpPort, 48574, 'install A\'s bound MCP port does not leak into install B');
assert.equal(planWith({ DODD_DASHBOARD_PORT: '38473' }).mcpPort, 'none', 'no MCP port for 38473 (+2 would be 38475)');
assert.equal(planWith({ DODD_DASHBOARD_PORT: '48472', DODD_MCP_PORT: '38474' }).mcpPort, 'none', 'an explicit port on 38472-38475 runs none for a moved install');
assert.equal(jsonPlan('start', '--port', '38472').mcpPort, 38474, 'the default install keeps 38474');

// Verify the persistent desktop-console route and exercise its exact encoded
// transport without opening a real window or launching the production app.
const consoleResult = path.join(tmp, 'console-argv.json');
const consoleBackend = path.join(tmp, 'console backend.mjs');
write(consoleBackend, "import fs from 'node:fs'; fs.writeFileSync(process.argv[2], JSON.stringify(process.argv.slice(3))); ");
const consoleArgv = ['with spaces', '&|<>^%!literal%', '"quoted"', '$(must remain data)'];
const desktop = windowsConsoleLaunch([consoleBackend, consoleResult, ...consoleArgv]);
assert.equal(desktop.command, 'cmd.exe');
assert.deepEqual(desktop.args.slice(0, 8), ['/d', '/c', 'start', '"Dodd dashboard"', 'cmd.exe', '/d', '/k', windowsPowerShell()]);
if (process.platform === 'win32') {
  const launched = spawnSync('powershell.exe', ['-NoProfile', '-EncodedCommand', desktop.args.at(-1)], {
    encoding: 'utf8', windowsHide: true,
  });
  assert.equal(launched.status, 0, launched.stderr);
  assert.deepEqual(JSON.parse(fs.readFileSync(consoleResult, 'utf8')), consoleArgv);
}

const moduleRoot = path.join(ws, 'modules');
const module = path.join(moduleRoot, 'fixture-launch');
write(path.join(module, 'dodd.module.yaml'), [
  'name: fixture-launch',
  'launchAdapter:',
  '  version: 1',
  '  entry: adapter.mjs',
].join('\n') + '\n');
write(path.join(module, 'adapter.mjs'), [
  "const [verb] = process.argv.slice(2);",
  "if (verb === 'check') { console.log('ready'); } else process.exit(7);",
].join('\n') + '\n');
write(path.join(ws, 'dodd.config.yaml'), [
  'instance:', '  name: fixture', '  kind: personal',
  'launch:', '  strategy: fixture-launch', 'moduleRoots:', '  - modules',
].join('\n') + '\n');
const strategy = await launchStrategy(ws, root);
assert.equal(strategy.name, 'adapter/fixture-launch');
assert.equal(await adapterAction({ ...strategy, verb: 'start', ws, core: root, port: 38472, env: process.env }), 7);

const pack = path.join(ws, 'dodd.pack.yaml');
const machine = path.join(ws, '.dodd', 'machine.yaml');
const contract = 'schema: dodd.pack/1\nid: fixture-pack\nversion: 1.0.0\npackApi: 1\nhost:\n  core: ">=0.0.0"\n';
const adapterRan = path.join(tmp, 'adapter-ran');
write(path.join(module, 'adapter.mjs'), `import fs from 'node:fs'; fs.writeFileSync(${JSON.stringify(adapterRan)}, 'ran'); console.log('ready');`);
write(pack, contract);
// A free port: a start looks at its port first, and the default one may serve the owner's dashboard.
const selectPort = await freePort();
const select = () => cli('start', '--port', String(selectPort), '--core', root, '--ws', ws);
const allowed = select();
assert.equal(allowed.status, 0, allowed.stderr);
assert.equal(fs.existsSync(adapterRan), true);
fs.rmSync(adapterRan);
write(machine, 'version: 1\npackOverrides:\n  fixture-pack: { enabled: false }\n');
const off = select();
assert.equal(off.status, 2, off.stderr);
assert.match(off.stderr.trim(), /^Launch strategy 'fixture-launch' cannot run: pack 'fixture-pack' is held .*off.*change launch\.strategy\.$/i);
assert.equal(fs.existsSync(adapterRan), false);
const callback = spawnSync(process.execPath, [path.join(root, 'ops/scripts/adapter-action.mjs'), 'check', strategy.name, ws, root, '1'], { encoding: 'utf8' });
assert.equal(callback.status, 2, callback.stderr);
assert.equal(callback.stderr, off.stderr);
assert.equal(fs.existsSync(adapterRan), false);
const coreModule = path.join(fakeCore, 'modules', 'fixture-launch');
write(path.join(coreModule, 'dodd.module.yaml'), fs.readFileSync(path.join(module, 'dodd.module.yaml'), 'utf8'));
write(path.join(coreModule, 'adapter.mjs'), 'console.log("ready");');
assert.equal((await launchStrategy(ws, fakeCore)).entry, fs.realpathSync(path.join(coreModule, 'adapter.mjs')));
fs.rmSync(machine);
write(pack, contract.replace('>=0.0.0', '>=99.0.0'));
const incompatible = select();
assert.equal(incompatible.status, 2, incompatible.stderr);
assert.match(incompatible.stderr, /fixture-launch.*fixture-pack.*99\.0\.0/);
write(pack, 'schema: dodd.pack/1\nid: [');
const broken = select();
assert.equal(broken.status, 2, broken.stderr);
assert.match(broken.stderr, /fixture-launch.*held.*dodd\.pack\.yaml/);
assert.equal(fs.existsSync(adapterRan), false);
fs.rmSync(pack);

// `start` without the separate `check`: only on the word of a launcher's `launch-adapter.json` that the pack lock
// pins together with the entry (lib/launch-strategy.mjs). A made-up pack and launcher; no port but free ones.
{
  const packDir = path.join(tmp, 'made-up pack');
  const moduleDir = path.join(packDir, 'modules', 'made-launch');
  const madeWs = path.join(tmp, 'made-up workspace');
  const adapter = path.join(moduleDir, 'adapter.mjs');
  const declaration = path.join(moduleDir, 'launch-adapter.json');
  const lockFile = path.join(madeWs, 'dodd.packs.lock.json');
  const calls = path.join(tmp, 'made-calls');
  const refusal = path.join(tmp, 'made-refusal'); // the state the launcher refuses with, when there is one
  const yes = '{"schema":"dodd.launch-adapter/1","checksOnStart":true}';
  const manifest = files => 'schema: dodd.pack/1\nid: made-up\nversion: 1.0.0\npackApi: 1\nhost:\n  core: ">=0.0.0"\n' +
    `contributions:\n  - id: launcher\n    type: route\n    files: [${files}]\n`;
  const pin = () => write(lockFile, JSON.stringify({ schema: 'dodd.packs.lock/2', packs: { 'made-up': { version: '1.0.0', source: 'local',
    origin: 'adopted', modules: ['made-launch'], artifact: installedIdentity(packDir, classifyPackFolder(packDir).manifest) } } }));
  write(path.join(moduleDir, 'dodd.module.yaml'), 'name: made-launch\nlaunchAdapter:\n  version: 1\n  entry: adapter.mjs\n  buildEntry: build.mjs\n');
  // The build takes the refusal away, as a real one gives the launcher its receipt.
  const build = path.join(moduleDir, 'build.mjs');
  write(build, [
    "import fs from 'node:fs';",
    "const [ws, , core, , port] = process.argv.slice(2);",
    "if (ws !== '--ws' || core !== '--core' || port !== '--port') process.exit(3);",
    `fs.appendFileSync(${JSON.stringify(calls)}, 'build\\n');`,
    `fs.rmSync(${JSON.stringify(refusal)}, { force: true });`, ''].join('\n'));
  // One set of checks for both verbs, which is what the declaration promises.
  write(adapter, [
    "import fs from 'node:fs';",
    'const [verb] = process.argv.slice(2);',
    `fs.appendFileSync(${JSON.stringify(calls)}, verb + '\\n');`,
    `if (fs.existsSync(${JSON.stringify(refusal)})) {`,
    `  const state = fs.readFileSync(${JSON.stringify(refusal)}, 'utf8');`,
    "  if (state === 'sleeps') setInterval(() => {}, 1000);",
    "  else if (state === 'floods') process.stderr.write('x'.repeat(17 * 1024 * 1024));",
    "  else if (state === 'dies') process.kill(process.pid, 'SIGKILL');",
    "  else {",
    "    console.log(state); console.error('made-up reason: ' + state); process.exitCode = 1;",
    // As a real launcher does, with its build command and the paths it was given.
    `    if (state.startsWith('receipt-')) console.error('Rebuild with: node "' + ${JSON.stringify(build)} + '" --ws "' + process.argv[4] + '" --core "' + process.argv[6] + '" --port ' + process.argv[8]);`,
    "  }",
    "} else if (verb === 'check') console.log('ready'); else process.exitCode = 7;", ''].join('\n'));
  write(path.join(madeWs, 'dodd.config.yaml'), 'instance:\n  kind: personal\nlaunch:\n  strategy: made-launch\nmoduleRoots:\n  - "../made-up pack/modules"\n');
  write(path.join(packDir, 'dodd.pack.yaml'), manifest('modules/made-launch'));

  const freePortNow = async () => {
    const server = net.createServer();
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    await new Promise(resolve => server.close(resolve));
    return port;
  };
  const made = await freePortNow();
  const env = { ...process.env, DODD_HOME: '', DODD_NO_BROWSER: '1' };
  const seen = () => (fs.existsSync(calls) ? fs.readFileSync(calls, 'utf8').trim().split('\n') : []);
  const startWith = (...args) => { fs.rmSync(calls, { force: true }); return cli('start', '--port', String(made), '--core', root, '--ws', madeWs, ...args); };
  const separate = why => {
    const r = startWith();
    assert.equal(r.status, 7, `${why}: ${r.stderr}`);
    assert.deepEqual(seen(), ['check', 'start'], why);
  };

  // The declaration is pinned with the entry: `start` runs once, and its exit code is passed on.
  write(declaration, yes);
  pin();
  assert.equal((await launchStrategy(madeWs, root)).checksOnStart, true);
  const once = startWith();
  assert.equal(once.status, 7, once.stderr);
  assert.deepEqual(seen(), ['start']);
  assert.match(once.stdout, /^Starting Dodd\r?\n/, 'text before anything else');
  // The updater starts an adapter through adapter-action.mjs: the same rule. `check` and `prepare` stay as they are.
  const callback = verb => {
    fs.rmSync(calls, { force: true });
    return spawnSync(process.execPath, [path.join(root, 'ops/scripts/adapter-action.mjs'), verb, 'adapter/made-launch', madeWs, root, String(made)], { cwd: tmp, encoding: 'utf8', env });
  };
  assert.equal(callback('start').status, 7);
  assert.deepEqual(seen(), ['start']);
  assert.equal(callback('check').stdout.trim(), 'ready');
  assert.deepEqual(seen(), ['check']);
  write(refusal, 'receipt-missing');
  assert.equal(callback('prepare').status, 0);
  assert.deepEqual(seen(), ['check', 'build'], 'prepare still asks check whether to build');
  assert.equal(fs.existsSync(refusal), false);

  // `--plan` and `--json` print the report and nothing else, with or without the declaration.
  const expected = { action: 'start', platform: process.platform, arch: process.arch, strategy: 'adapter/made-launch',
    prerequisites: [{ name: 'node>=22', available: true, version: process.versions.node }], status: 'ready', port: made };
  for (const flags of [['--plan', '--json'], ['--plan']]) {
    const plan = startWith(...flags);
    assert.equal(plan.stdout, JSON.stringify(expected, null, flags.length === 2 ? 0 : 2) + '\n', plan.stderr);
    assert.deepEqual(seen(), []);
  }
  assert.doesNotMatch(startWith('--json').stdout, /Starting Dodd/);
  // The line is out before the config is read: a config nobody can parse still says it first.
  const goodConfig = fs.readFileSync(path.join(madeWs, 'dodd.config.yaml'), 'utf8');
  write(path.join(madeWs, 'dodd.config.yaml'), 'launch: [\n');
  const unreadable = startWith();
  assert.equal(unreadable.status, 2);
  assert.match(unreadable.stdout, /^Starting Dodd\r?\n$/);
  assert.match(unreadable.stderr, /unreadable-workspace-config/);
  assert.match(unreadable.stderr, /dodd\.config\.yaml can't be read, probably a typo in the YAML\. `dodd doctor` names the line\./);
  // A typo never keeps anyone from stopping or seeing their own dashboard.
  write(path.join(madeWs, 'dodd.config.yaml'), 'jobs: [\n');
  for (const action of ['stop', 'status']) {
    const r = spawnSync(process.execPath, [path.join(root, 'ops/scripts/dodd.mjs'), action, '--ws', madeWs, '--port', String(made)], { encoding: 'utf8', env: process.env });
    assert.match(r.stderr, /dodd\.config\.yaml can't be read/, action);
    assert.doesNotMatch(r.stdout + r.stderr, /unreadable-workspace-config/, action);
  }
  // With a launch adapter named, the stock stop must not answer for it.
  write(path.join(madeWs, 'dodd.config.yaml'), 'launch:\n  strategy: served\n bad: [\n');
  const adapted = spawnSync(process.execPath, [path.join(root, 'ops/scripts/dodd.mjs'), 'stop', '--ws', madeWs, '--port', String(made)], { encoding: 'utf8', env: process.env });
  assert.equal(adapted.status, 2, adapted.stdout + adapted.stderr);
  assert.match(adapted.stderr, /unreadable-workspace-config/);
  write(path.join(madeWs, 'dodd.config.yaml'), goodConfig);

  // Anything but the exact declaration keeps the separate check, each one pinned as it is.
  for (const text of ['{', '[]', 'null', '{}', yes.replace('/1', '/2'), yes.replace('true', 'false'), yes.replace('true', '"true"'),
    yes.replace('true', '1'), `${yes.slice(0, -1)},"pad":"${'x'.repeat(5000)}"}`]) {
    write(declaration, text);
    pin();
    separate(text.slice(0, 80));
  }
  fs.rmSync(declaration);
  fs.mkdirSync(declaration);
  pin();
  separate('a folder cannot be read');
  fs.rmdirSync(declaration);
  pin();
  separate('no file');
  // Never from the workspace or its .dodd folder.
  write(path.join(madeWs, 'launch-adapter.json'), yes);
  write(path.join(madeWs, '.dodd', 'launch-adapter.json'), yes);
  separate('a declaration elsewhere is not read');
  // A link, pinned by the bytes it leads to. File links need a right Windows accounts often lack: CI runs this on Linux.
  const outside = path.join(tmp, 'outside-declaration.json');
  write(outside, yes);
  let linked = false;
  try { fs.symlinkSync(outside, declaration, 'file'); linked = true; } catch (error) { if (error.code !== 'EPERM') throw error; console.log('dodd action selftest: no right to make a file link here; the link case was not run'); }
  if (linked) {
    pin();
    separate('a link that leads out of the module');
    fs.rmSync(declaration);
  }

  // The pack's pin must cover the declaration and the entry.
  write(declaration, yes);
  fs.rmSync(lockFile);
  separate('no lock: nothing is pinned');
  for (const [files, why] of [['modules/made-launch/adapter.mjs', 'the declaration is not pinned'], ['modules/made-launch/launch-adapter.json', 'the entry is not pinned']]) {
    write(path.join(packDir, 'dodd.pack.yaml'), manifest(files));
    pin();
    separate(why);
  }
  write(path.join(packDir, 'dodd.pack.yaml'), manifest('modules/made-launch/adapter.mjs, modules/made-launch/dodd.module.yaml'));
  fs.rmSync(declaration);
  pin();
  write(declaration, yes);
  separate('added after a pin that lists single files: not read');
  write(path.join(packDir, 'dodd.pack.yaml'), manifest('modules/made-launch'));
  const held = why => {
    const r = startWith();
    assert.equal(r.status, 2, why);
    assert.match(r.stderr, /made-launch.*pack 'made-up' is held/, why);
    assert.deepEqual(seen(), [], why);
  };
  fs.rmSync(declaration);
  pin();
  write(declaration, yes);
  held('a declaration added to a pinned folder fails the pin check');
  write(declaration, yes.replace('true', 'false'));
  pin();
  write(declaration, yes);
  held('a changed declaration fails the pin check');
  // A pack that is also the core folder: the gate compares nothing there, so the declaration's own check must.
  write(path.join(packDir, 'package.json'), '{"name":"made-up","version":"1.0.0"}');
  write(path.join(madeWs, 'dodd.config.yaml'), 'instance:\n  kind: personal\nlaunch:\n  strategy: made-launch\n');
  assert.equal((await launchStrategy(madeWs, packDir)).checksOnStart, undefined, 'changed after the pin, in a pack that is the core folder');
  pin();
  assert.equal((await launchStrategy(madeWs, packDir)).checksOnStart, true, 'the same pack with the bytes the lock pins');
  fs.rmSync(path.join(packDir, 'package.json'));
  write(path.join(madeWs, 'dodd.config.yaml'), goodConfig);
  // A pack that is not under the contract has no pin, whatever its launcher says.
  write(path.join(module, 'launch-adapter.json'), yes);
  assert.equal((await launchStrategy(ws, root)).checksOnStart, undefined);
  fs.rmSync(path.join(module, 'launch-adapter.json'));

  // A refused start ends the same both ways: state word, exit code, the reason in words, the port left free.
  for (const state of ['busy', 'receipt-missing', 'receipt-stale', 'config-error']) {
    write(refusal, state);
    for (const [text, ran] of [[yes, ['start']], [null, ['check']]]) {
      if (text) write(declaration, text); else fs.rmSync(declaration);
      pin();
      const r = startWith();
      assert.equal(r.status, 1, `${state}: ${r.stderr}`);
      assert.deepEqual(r.stdout.trim().split(/\r?\n/), ['Starting Dodd', state]);
      assert.match(r.stderr, new RegExp(`made-up reason: ${state}`));
      // Without the declaration the words come from the core; with it, from the launcher's own start.
      assert.equal(/^Dodd was not started: .+, then start again\.\r?\n/.test(r.stderr), !text, r.stderr);
      assert.deepEqual(seen(), ran);
      const after = net.createServer();
      await new Promise((resolve, reject) => { after.once('error', reject); after.listen(made, '127.0.0.1', resolve); });
      await new Promise(resolve => after.close(resolve));
    }
  }
  // The launcher's own words are printed without secrets and control codes; the updater keeps them in a log.
  fs.rmSync(declaration, { force: true });
  pin();
  const madeUpSecret = 'made-up-value-4711';
  write(refusal, `busy TUNNEL_TOKEN=${madeUpSecret} \u001b[31mred`);
  const masked = startWith();
  assert.match(masked.stderr, /made-up reason: busy/);
  assert.equal(masked.stderr.includes(madeUpSecret) || masked.stderr.includes('\u001b'), false, 'masked');
  fs.rmSync(refusal);

  // A missing or old build: what the core prints leads to a build and to a start that runs. A launcher that
  // names a build script (`buildEntry`) is built with it; one that does not says how in its own `check`.
  const typed = line => spawnSync(line, { cwd: tmp, env, shell: true, encoding: 'utf8' });
  const moduleYaml = path.join(moduleDir, 'dodd.module.yaml');
  const withBuild = fs.readFileSync(moduleYaml, 'utf8');
  const withoutBuild = withBuild.replace('  buildEntry: build.mjs\n', '');
  assert.notEqual(withoutBuild, withBuild);
  for (const yaml of [withBuild, withoutBuild]) {
    write(moduleYaml, yaml);
    pin();
    for (const state of ['receipt-missing', 'receipt-stale']) {
      write(refusal, state);
      const r = startWith();
      assert.equal(r.status, 1, r.stderr);
      assert.doesNotMatch(r.stderr, /dodd update/);
      let line = r.stderr.split(/\r?\n/)[1].trim();
      if (yaml === withoutBuild) {
        assert.match(line, /^node ".+adapter\.mjs" check --ws /);
        line = typed(line).stderr.match(/^Rebuild with: (.+?)\r?$/m)[1];
      } else assert.match(line, /^node ".+build\.mjs" --ws /);
      fs.rmSync(calls, { force: true });
      const built = typed(line);
      assert.equal(built.status, 0, `${line}\n${built.stderr}`);
      assert.deepEqual(seen(), ['build']);
      assert.equal(startWith().status, 7, 'the start after the build runs');
      assert.deepEqual(seen(), ['check', 'start']);
    }
    // A path that a shell would read differently: no command, the script is named in words. The second name has
    // the curly quotes PowerShell takes for double quotes.
    for (const name of ['ws $(echo x)', 'ws \u201ex\u201c \u201d']) {
      const odd = path.join(tmp, name);
      for (const file of ['dodd.config.yaml', 'dodd.packs.lock.json']) write(path.join(odd, file), fs.readFileSync(path.join(madeWs, file), 'utf8'));
      write(refusal, 'receipt-missing');
      const r = cli('start', '--port', String(made), '--core', root, '--ws', odd);
      assert.equal(r.status, 1, r.stderr);
      assert.match(r.stderr.split(/\r?\n/)[0], yaml === withBuild
        ? /No command is shown.+build script \(.+build\.mjs\) for this workspace, then start again\.$/
        : /No command is shown.+check \(.+adapter\.mjs\) for how to build for this workspace, then start again\.$/, name);
      assert.doesNotMatch(r.stderr, /^\s+node /m);
      fs.rmSync(refusal);
    }
  }
  write(moduleYaml, withBuild);
  pin();

  // A backslash beside the closing quote garbles the printed line. No folder has to exist for this: a drive's
  // root and a share on Windows, a name with a backslash elsewhere.
  write(refusal, 'receipt-missing');
  for (const at of process.platform === 'win32' ? [path.parse(tmp).root, '\\\\server\\share\\ws'] : [path.join(tmp, 'ws\\'), path.join(tmp, 'a\\b')]) {
    // Windows answers UNKNOWN for a share that is not there. Every system does so here, without asking the network.
    const share = at !== path.parse(at).root && (process.platform === 'win32' ? path.parse(at).root : at);
    // The caller's own secrets stay out; with a made-up one, a note about what can't be read comes before the sentence.
    const plain = Object.fromEntries(Object.entries(env).filter(([name, value]) => !holdsSecret(name, value)));
    for (const secret of [{}, { MADE_UP_PASSWORD: 'made-up-value-4712' }]) {
      const said = [];
      const { log, error } = console;
      const { readFileSync, readdirSync, statSync } = fs;
      const unknown = read => function (file, ...rest) {
        if (share && String(file).startsWith(share)) throw Object.assign(new Error('UNKNOWN: unknown error'), { code: 'UNKNOWN' });
        return read.call(this, file, ...rest);
      };
      Object.assign(fs, { readFileSync: unknown(readFileSync), readdirSync: unknown(readdirSync), statSync: unknown(statSync) });
      console.log = () => {};
      console.error = (...words) => said.push(words.join(' '));
      try {
        assert.equal(await adapterAction({ entry: adapter, buildEntry: build, verb: 'start', ws: at, core: root, port: made, env: { ...plain, ...secret } }), 1);
      } finally { Object.assign(console, { log, error }); Object.assign(fs, { readFileSync, readdirSync, statSync }); }
      const why = `${at}: ${said.join('\n')}`;
      assert.ok(said.some(line => /^Dodd was not started: .*No command is shown/.test(line)), why);
      assert.doesNotMatch(said.join('\n'), /^\s+node /m, at);
      assert.equal(said.join('\n').includes('made-up-value'), false, at);
      const notes = said.filter(line => line.startsWith('[dodd] handed to '));
      if (share) assert.equal(notes.length, secret.MADE_UP_PASSWORD ? 1 : 0, why);
      if (notes.length) assert.match(notes[0], /can't be read \(UNKNOWN\).*: MADE_UP_PASSWORD$/, why);
    }
  }
  fs.rmSync(refusal);

  // A `check` that ends badly: words about the time only when it ran out of it.
  for (const [mode, words] of [['floods', /check printed too much/], ['sleeps', /check did not finish within 15 seconds/], ['dies', /check was ended by SIGKILL/]]) {
    if (mode === 'dies' && process.platform === 'win32') continue; // Windows reports no signal
    write(refusal, mode);
    const r = startWith();
    assert.equal(r.status, 1, `${mode}: ${r.stderr}`);
    assert.deepEqual(r.stdout.trim().split(/\r?\n/), ['Starting Dodd', 'config-error'], mode);
    assert.match(r.stderr, words);
    assert.equal(/15 seconds/.test(r.stderr), mode === 'sleeps', mode);
    assert.deepEqual(seen(), ['check'], mode);
  }

  // Without the mask nothing of the launcher's words is printed; the reason still is.
  const noMask = path.join(tmp, 'no-mask.mjs');
  write(noMask, [
    "import { registerHooks } from 'node:module';",
    'registerHooks({ resolve(specifier, context, next) {',
    "  if (specifier.endsWith('/log-mask.mjs')) throw new Error('made up: the mask cannot be loaded');",
    '  return next(specifier, context);',
    '} });', ''].join('\n'));
  write(refusal, 'busy');
  const unmasked = spawnSync(process.execPath, ['--import', pathToFileURL(noMask).href, path.join(root, 'ops/scripts/adapter-action.mjs'),
    'start', 'adapter/made-launch', madeWs, root, String(made)], { cwd: tmp, encoding: 'utf8', env });
  assert.equal(unmasked.status, 1, unmasked.stderr);
  assert.equal(unmasked.stdout.trim(), 'busy');
  assert.match(unmasked.stderr, /^Dodd was not started: its workspace or port is already in use\./);
  assert.doesNotMatch(unmasked.stderr, /made-up reason/);
  fs.rmSync(refusal);

  // A file or the lock that changes while the declaration is read never makes it count. The changes are made
  // at the reader's own look at the file and right after its first read, both after the gate has passed.
  const meanwhile = async ({ before, after }) => {
    const { lstatSync, readFileSync } = fs;
    const byReader = file => String(file).endsWith('launch-adapter.json') && new Error().stack.split('\n')[3].includes('pinnedChecksOnStart');
    let looked = 0;
    let read = 0;
    fs.lstatSync = function (file, ...rest) {
      if (byReader(file) && !looked++) before?.();
      return lstatSync.call(this, file, ...rest);
    };
    fs.readFileSync = function (file, ...rest) {
      const ours = byReader(file);
      const text = readFileSync.call(this, file, ...rest);
      if (ours && !read++) after?.();
      return text;
    };
    try {
      const answer = (await launchStrategy(madeWs, root)).checksOnStart;
      assert.ok(looked && read, 'the change was made while the declaration was read');
      return answer;
    } finally { Object.assign(fs, { lstatSync, readFileSync }); }
  };
  const no = yes.replace('true', 'false');
  write(declaration, yes);
  pin();
  assert.equal(await meanwhile({}), true, 'nothing changes: it counts');
  assert.equal(await meanwhile({ after: () => write(declaration, `${yes}\n`) }), undefined, 'the file changes after it was read');
  write(declaration, no);
  pin();
  assert.equal(await meanwhile({ before: () => write(declaration, yes), after: () => write(declaration, no) }), undefined,
    'changed before the read and put back before the comparison with the pin');
  write(declaration, yes);
  pin();
  assert.equal(await meanwhile({ before: () => fs.rmSync(lockFile) }), undefined, 'the lock goes away in between');
  write(declaration, `${yes}\n`);
  pin();
  const otherLock = fs.readFileSync(lockFile, 'utf8');
  write(declaration, yes);
  pin();
  assert.equal(await meanwhile({ before: () => write(lockFile, otherLock) }), undefined, 'the lock changes in between');
  fs.rmSync(lockFile);
  assert.equal(await meanwhile({ before: () => write(lockFile, otherLock) }), undefined, 'a lock appears that pins other bytes');

  // A port another program has: refused in words before any launcher runs, the same both ways.
  const occupant = net.createServer(socket => socket.destroy());
  await new Promise(resolve => occupant.listen(made, '127.0.0.1', resolve));
  for (const text of [yes, null]) {
    if (text) write(declaration, text); else fs.rmSync(declaration);
    pin();
    fs.rmSync(calls, { force: true });
    const r = await new Promise(resolve => {
      const child = spawn(process.execPath, [entry, 'start', '--port', String(made), '--core', root, '--ws', madeWs], { cwd: tmp, env });
      let stderr = '';
      child.stderr.on('data', data => { stderr += data; });
      child.on('close', status => resolve({ status, stderr }));
    });
    assert.equal(r.status, 2, r.stderr);
    assert.match(r.stderr, new RegExp(`Port ${made} is used by another program`));
    assert.deepEqual(seen(), []);
  }
  await new Promise(resolve => occupant.close(resolve));
}

// Use the Status page's invocation of a copied updater. The dashboard points
// at the old release directory while the updater must follow the install link.
const versions = path.join(tmp, 'versions');
const oldCore = path.join(versions, 'fixture@1.0.0');
const newCore = path.join(versions, 'fixture@2.0.0');
const coreLink = path.join(tmp, 'fixture install');
const updater = path.join(tmp, 'copied update.mjs');
const trace = path.join(ws, 'trace');
const receipt = path.join(ws, 'receipt');
const failBuild = path.join(ws, 'fail-build');
const blockUpgrade = path.join(ws, 'block-upgrade');
const busyRollback = path.join(ws, 'busy-rollback');
const noSqlite = path.join(ws, 'no-sqlite');
const holdIn = path.join(ws, 'hold-in');
const reviewedPlan = 'fixture-plan';
const layoutBlocker = 'pack fixture-pack is not in the versions layout';
const asJS = JSON.stringify;
write(path.join(versions, 'state.json'), JSON.stringify({ repos: { fixture: { link: coreLink } } }));
write(updater, fs.readFileSync(path.join(root, 'ops/scripts/update.mjs'), 'utf8'));
for (const [dir, version] of [[oldCore, '1.0.0'], [newCore, '2.0.0']]) {
  write(path.join(dir, 'package.json'), JSON.stringify({ name: 'fixture', version }));
  const scripts = path.join(dir, 'ops/scripts');
  write(path.join(scripts, 'adapter-action.mjs'), fs.readFileSync(path.join(root, 'ops/scripts/adapter-action.mjs'), 'utf8'));
  flipLink(path.join(scripts, 'lib'), path.join(root, 'ops/scripts/lib'));
  flipLink(path.join(dir, 'packages'), path.join(root, 'packages'));
}
write(path.join(oldCore, 'ops/scripts/upgrade.mjs'), `
  import fs from 'node:fs';
  import { flipLink } from './lib/versions.mjs';
  // A step that takes long enough to be interrupted (the marker names it), and the recovery after it.
  const txnJournal = (state) => { fs.mkdirSync(${asJS(path.join(ws, '.dodd/updates/txn/fixture-txn'))}, { recursive: true }); fs.writeFileSync(${asJS(path.join(ws, '.dodd/updates/txn/fixture-txn/journal.json'))}, JSON.stringify({ state })); };
  const hold = (step, state) => {
    if (!process.argv.includes(step) || !fs.existsSync(${asJS(holdIn)}) || fs.readFileSync(${asJS(holdIn)}, 'utf8') !== step) return;
    txnJournal(state);
    if (step === 'commit') flipLink(${asJS(coreLink)}, ${asJS(newCore)});
    fs.appendFileSync(${asJS(trace)}, 'held:' + step + '\\n');
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30000);
  };
  hold('prepare', 'preparing'); hold('commit', 'switching');
  if (process.argv.includes('--recover')) {
    flipLink(${asJS(coreLink)}, ${asJS(oldCore)});
    txnJournal('rolled-back');
    fs.appendFileSync(${asJS(trace)}, 'recover\\n');
  } else if (process.argv.includes('--check')) {
    const blockers = fs.existsSync(${asJS(blockUpgrade)}) ? [${asJS(layoutBlocker)}] : [];
    console.log(JSON.stringify({ core: { current: '1.0.0', target: '2.0.0' }, packs: [], layout: 'versions', blockers, planId: ${asJS(reviewedPlan)} }));
  } else if (process.argv.includes('prepare')) {
    // The update transaction's phases (update.mjs): prepare names the transaction, commit switches.
    if (process.argv[process.argv.indexOf('--expected-plan') + 1] !== ${asJS(reviewedPlan)}) throw new Error('reviewed plan not forwarded');
    if (fs.existsSync(${asJS(noSqlite)})) {
      console.error('  with \`npx node-gyp rebuild --release\` (needs the C++ build tools).\\nupgrade: ensure-native failed in the new folder: gave up after 3 tries and 50 s. Nothing was switched.');
      process.exit(2);
    }
    console.log(JSON.stringify({ txn: 'fixture-txn' }));
  } else if (process.argv.includes('commit')) {
    if (process.env.NODE_ENV === 'production') throw new Error('maintenance install inherited production-only mode');
    fs.appendFileSync(${asJS(trace)}, 'upgrade\\n');
    flipLink(${asJS(coreLink)}, ${asJS(newCore)});
    console.log('Checking the install:\\n  warn  Dodd\\'s rules: a row of doctor');
    console.log('Dodd\\'s rules: a made-up line.\\nDodd\\'s rules, by hand: a made-up step.');
  } else if (process.argv.includes('rollback')) {
    // The rollback's outcomes update.mjs must tell apart (the marker names one). verified: #40's refusal, another
    // installer holds versions/.install.lock; nothing moved. rolling-back: it stopped part-way. rollback-incomplete:
    // the links are back, only a migration revert conflicted.
    const mode = fs.existsSync(${asJS(busyRollback)}) ? fs.readFileSync(${asJS(busyRollback)}, 'utf8') : '';
    if (mode) {
      const journal = ${asJS(path.join(ws, '.dodd/updates/txn/fixture-txn/journal.json'))};
      fs.mkdirSync(journal.slice(0, -'/journal.json'.length), { recursive: true });
      fs.writeFileSync(journal, mode === 'unreadable' ? '{ not json' : JSON.stringify({ state: mode === 'verified-ebusy' ? 'verified' : mode }));
      if (mode === 'verified-ebusy') console.error('upgrade: EBUSY: resource busy or locked, rename versions/state.json');
      if (mode === 'verified') console.error('upgrade: another install, update or rollback runs in <versions> (process 1, dodd-cli, live): wait for it, or delete <versions>/.install.lock if none runs. Nothing was moved; transaction fixture-txn is still verified: run node ops/scripts/upgrade.mjs --recover --ws "<ws>" --yes once the other installer has finished');
      if (mode === 'rolling-back') console.error('upgrade: fixture crash during the rollback');
      if (mode === 'unreadable') console.error('upgrade: EBUSY: resource busy or locked, rename journal.json');
      if (mode === 'rollback-incomplete') {
        flipLink(${asJS(coreLink)}, ${asJS(oldCore)});
        console.log('Transaction fixture-txn: rollback-incomplete.');
        console.log('changed since the migration ran, so left alone: notes.md');
      }
      process.exit(mode.startsWith('verified') ? 2 : 1);
    }
    flipLink(${asJS(coreLink)}, ${asJS(oldCore)});
  }
`);
fs.mkdirSync(path.join(ws, 'content'));
write(path.join(module, 'dodd.module.yaml'), [
  'name: fixture-launch', 'launchAdapter:', '  version: 1', '  entry: adapter.mjs', '  buildEntry: build.mjs',
].join('\n') + '\n');
const fixtureContext = `
  import fs from 'node:fs';
  import path from 'node:path';
  const args = process.argv.slice(2);
  const opt = key => args[args.indexOf(key) + 1];
  const version = JSON.parse(fs.readFileSync(path.join(opt('--core'), 'package.json'), 'utf8')).version;
`;
write(path.join(module, 'adapter.mjs'), fixtureContext + `
  import net from 'node:net';
  fs.appendFileSync(${asJS(trace)}, args[0] + ':' + version + '\\n');
  if (args[0] === 'stop' && fs.existsSync(${asJS(holdIn)}) && fs.readFileSync(${asJS(holdIn)}, 'utf8') === 'stop') {
    fs.appendFileSync(${asJS(trace)}, 'held:stop\\n');
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30000);
  } else if (args[0] === 'check') {
    const built = fs.readFileSync(${asJS(receipt)}, 'utf8');
    console.log(built === version ? 'ready' : 'receipt-stale');
    process.exitCode = built === version ? 0 : 1;
  } else if (args[0] === 'start') {
    // Answers the page an update asks for after the start (lib/page-check.mjs).
    const { createServer } = await import('node:http');
    const server = createServer((q, r) => r.end('<p data-update-check="ok">'));
    server.listen(Number(opt('--port')), '127.0.0.1', () => {
      setTimeout(() => server.close(), 2000);
    });
  }
`);
write(path.join(module, 'build.mjs'), fixtureContext + `
  fs.appendFileSync(${asJS(trace)}, 'build:' + version + '\\n');
  if (fs.existsSync(${asJS(failBuild)})) {
    console.error('fixture compiler failed');
    process.exit(1);
  }
  await new Promise(resolve => setTimeout(resolve, 250));
  fs.writeFileSync(${asJS(receipt)}, version);
`);
const port = await freePort();
const runUpdater = (...flags) => spawnSync(process.execPath, [
  updater, '--ws', ws, '--core', oldCore, '--port', String(port), ...flags,
], { cwd: tmp, encoding: 'utf8', timeout: 45000, env: { ...process.env, NODE_ENV: 'production' } });
const readTrace = () => fs.readFileSync(trace, 'utf8').trim().split('\n');
const statusFile = path.join(ws, '.dodd/updates/status.json');
const readStatus = () => JSON.parse(fs.readFileSync(statusFile, 'utf8'));
const samePathOf = (link, dir) => fs.realpathSync.native(link) === fs.realpathSync.native(dir);
flipLink(coreLink, oldCore);
write(receipt, '0.9.0');
const preview = runUpdater('--check');
assert.equal(preview.status, 0, preview.stderr);
assert.equal(JSON.parse(preview.stdout).plan.core.target, '2.0.0');
assert.equal(JSON.parse(preview.stdout).plan.planId, reviewedPlan);
assert.equal(fs.existsSync(statusFile), false);
assert.equal(fs.existsSync(trace), false);

write(pack, contract);
write(machine, 'version: 1\npackOverrides:\n  fixture-pack: { enabled: false }\n');
const heldPreview = runUpdater('--check');
assert.equal(heldPreview.status, 0, heldPreview.stderr);
assert.equal(JSON.parse(heldPreview.stdout).plan.error, off.stderr.trim());
assert.equal(fs.existsSync(trace), false);
fs.rmSync(pack);
fs.rmSync(machine);

const workspaceConfig = path.join(ws, 'dodd.config.yaml');
const originalConfig = fs.readFileSync(workspaceConfig, 'utf8');
write(workspaceConfig, originalConfig.replace('strategy: fixture-launch', 'strategy: missing-adapter'));
const invalidPreview = runUpdater('--check');
assert.equal(invalidPreview.status, 0, invalidPreview.stderr);
assert.equal(JSON.parse(invalidPreview.stdout).plan.error,
  'Could not resolve the workspace launch adapter. Check launch.strategy and the installed module.');
write(workspaceConfig, originalConfig);

// A temp folder that can't be written (on a full disk, say): a plain sentence, and nothing is stopped. This one is
// below a file, because Windows PowerShell makes a temp folder that is only missing.
if (process.platform === 'win32') {
  const gone = path.join(updater, 'temp');
  const noTemp = (...flags) => spawnSync(process.execPath, [updater, '--ws', ws, '--core', oldCore, '--port', String(port), ...flags],
    { cwd: tmp, encoding: 'utf8', timeout: 45000, env: { ...process.env, TEMP: gone, TMP: gone } });
  let r = noTemp('--check');
  assert.equal(r.status, 0, r.stderr);
  assert.match(JSON.parse(r.stdout).plan.error, /the temp folder .* can't be written \(ENOENT\)/);
  r = noTemp();
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stdout, /Not updated, the dashboard was not stopped: the temp folder .* can't be written \(ENOENT\)/);
  assert.doesNotMatch(r.stderr, /\n\s+at /);
  assert.equal(readStatus().state, 'failed');
  assert.equal(fs.existsSync(trace), false);
}

write(blockUpgrade, '');
const blockedPreview = runUpdater('--check');
assert.equal(blockedPreview.status, 0, blockedPreview.stderr);
assert.deepEqual(JSON.parse(blockedPreview.stdout).plan.blockers, [layoutBlocker]);
const blockedUpdate = runUpdater('--stop-mcp');
assert.notEqual(blockedUpdate.status, 0, blockedUpdate.stderr);
assert.equal(fs.existsSync(trace), false);
assert.match(readStatus().error, /pack fixture-pack is not in the versions layout/);
fs.rmSync(blockUpgrade);

const driftedUpdate = runUpdater('--expected-plan', 'old-preview', '--stop-mcp');
assert.equal(driftedUpdate.status, 1, driftedUpdate.stderr);
assert.match(readStatus().error, /plan changed after preflight/);
assert.equal(fs.existsSync(trace), false);

// ensure-native's reason alone, without the end of its advice, which stands in the line before.
write(noSqlite, '');
const unfetched = runUpdater();
assert.equal(unfetched.status, 1, unfetched.stderr);
assert.match(unfetched.stdout, /the dashboard was not stopped: ensure-native failed in the new folder: gave up after 3 tries and 50 s\. Nothing was switched\./);
assert.equal(fs.existsSync(trace), false);
fs.rmSync(noSqlite);

const restart = runUpdater('--restart-only');
assert.equal(restart.status, 1, restart.stderr);
assert.deepEqual(readTrace(), ['stop:1.0.0', 'check:1.0.0']);
assert.equal(readStatus().state, 'failed');

write(receipt, '1.0.0');
write(trace, '');
write(failBuild, '');
const buildFailure = runUpdater();
assert.equal(buildFailure.status, 1, buildFailure.stderr);
// V4: the new release's build fails, so the transaction rolls back and the previous release starts again.
assert.deepEqual(readTrace(), ['stop:1.0.0', 'upgrade', 'check:2.0.0', 'build:2.0.0', 'check:1.0.0', 'check:1.0.0', 'start:1.0.0']);
assert.equal(readStatus().state, 'rolled-back');
assert.match(readStatus().error, /the new release did not start: Launch adapter could not prepare/);
// `dodd update` says what happened: the state, the plan and where the log is.
assert.match(buildFailure.stdout, /Not updated: the update was rolled back: the new release did not start/);
assert.match(buildFailure.stdout, /planned: core 1\.0\.0 -> 2\.0\.0/);
assert.ok(!buildFailure.stdout.includes('made-up') && !readStatus().rules, "an update that went back claims nothing about Dodd's rules");
assert.ok(buildFailure.stdout.includes(`log: ${readStatus().log}`), buildFailure.stdout);
assert.match(fs.readFileSync(readStatus().log, 'utf8'), /fixture compiler failed/);

// The rollback after a failed start, three ways it does not end rolled-back.
const failedRollback = (mode) => {
  flipLink(coreLink, oldCore);
  write(trace, '');
  write(busyRollback, mode);
  const r = runUpdater();
  const seen = { r, trace: readTrace(), status: readStatus(), onNew: samePathOf(coreLink, newCore) };
  fs.unlinkSync(busyRollback);
  fs.rmSync(path.join(ws, '.dodd/updates/txn'), { recursive: true, force: true });
  return seen;
};
// verified (#40, busy): nothing was rolled back, so nothing starts as the previous release.
let fr = failedRollback('verified');
assert.equal(fr.r.status, 1, fr.r.stderr);
assert.deepEqual(fr.trace, ['stop:1.0.0', 'upgrade', 'check:2.0.0', 'build:2.0.0'], 'no build or start after a refused rollback');
assert.equal(fr.status.state, 'failed');
assert.match(fr.status.error, /its rollback was refused \(another install, update or rollback runs in .*Nothing was moved; transaction fixture-txn is still verified/);
assert.match(fr.status.error, /nothing was rolled back and the dashboard was not started\. Once the other installer finishes, run node ".*upgrade\.mjs" --recover --ws ".*" --yes/);
assert.ok(fr.onNew, 'the selection is still the new release');
assert.match(fr.r.stdout, /Update failed: the new release did not start .*nothing was rolled back/);
// rolling-back: the rollback stopped part-way; nothing starts, recover is named, no "other installer".
fr = failedRollback('rolling-back');
assert.equal(fr.r.status, 1, fr.r.stderr);
assert.deepEqual(fr.trace, ['stop:1.0.0', 'upgrade', 'check:2.0.0', 'build:2.0.0']);
assert.match(fr.status.error, /its rollback did not finish \(fixture crash during the rollback; transaction fixture-txn is rolling-back\): the dashboard was not started\. Run node ".*" --recover/);
assert.doesNotMatch(fr.status.error, /other installer/);
// unreadable: the journal cannot be read after a failed rollback; fail closed, as for rolling-back.
fr = failedRollback('unreadable');
assert.equal(fr.r.status, 1, fr.r.stderr);
assert.deepEqual(fr.trace, ['stop:1.0.0', 'upgrade', 'check:2.0.0', 'build:2.0.0'], 'nothing starts when the journal cannot be read');
assert.match(fr.status.error, /its rollback did not finish \(EBUSY: resource busy or locked, rename journal\.json; transaction fixture-txn is unreadable\): the dashboard was not started\. Run node ".*" --recover/);
// A refused rollback whose reason only says busy (EBUSY) is not #40's lock refusal: no "other installer".
fr = failedRollback('verified-ebusy');
assert.deepEqual(fr.trace, ['stop:1.0.0', 'upgrade', 'check:2.0.0', 'build:2.0.0']);
assert.match(fr.status.error, /its rollback was refused \(EBUSY: resource busy or locked, rename versions\/state\.json\): nothing was rolled back and the dashboard was not started\. Run node /);
assert.doesNotMatch(fr.status.error, /other installer/);
// rollback-incomplete: the links are back, so the previous release starts (as before); --keep-changes is named.
fr = failedRollback('rollback-incomplete');
assert.equal(fr.r.status, 1, fr.r.stderr);
assert.deepEqual(fr.trace, ['stop:1.0.0', 'upgrade', 'check:2.0.0', 'build:2.0.0', 'check:1.0.0', 'check:1.0.0', 'start:1.0.0'], 'the previous release starts');
assert.equal(fr.status.state, 'rollback-incomplete');
assert.match(fr.status.error, /the rollback left files a migration changed \(.*changed since the migration ran, so left alone: notes\.md\): restore them and run .* --recover --ws ".*" --yes, or keep them: .* --recover --ws ".*" --yes --keep-changes/);
assert.ok(!fr.onNew, 'the previous release is the selection');

// Ctrl+C ends the step that runs, not the update: before the switch nothing is stopped, after it the previous
// release comes back and its dashboard starts. While the dashboard is being stopped it goes down all the same, so it
// has to come back too. (Windows: the step has no console, so Ctrl+C never reaches it.)
if (process.platform !== 'win32') {
  fs.unlinkSync(failBuild);
  for (const [step, state, expected] of [
    ['prepare', 'failed', ['held:prepare', 'recover']],
    ['stop', 'rolled-back', ['stop:1.0.0', 'held:stop', 'recover', 'check:1.0.0', 'check:1.0.0', 'start:1.0.0']],
    ['commit', 'rolled-back', ['stop:1.0.0', 'held:commit', 'recover', 'check:1.0.0', 'check:1.0.0', 'start:1.0.0']],
  ]) {
    flipLink(coreLink, oldCore);
    write(trace, '');
    write(holdIn, step);
    // The dashboard that was told to stop: it closes its port only after the signal.
    const running = step === 'stop' ? net.createServer((socket) => socket.destroy()) : null;
    if (running) await new Promise((resolve, reject) => { running.once('error', reject); running.listen(port, '127.0.0.1', resolve); });
    // Its own process group, as in a terminal: the signal goes to the update and to the step.
    const child = spawn(process.execPath, [updater, '--ws', ws, '--core', oldCore, '--port', String(port)], { cwd: tmp, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (data) => { out += data; });
    const ended = new Promise((resolve) => child.once('close', (code, signal) => resolve({ code, signal })));
    for (const end = Date.now() + 30000; !fs.readFileSync(trace, 'utf8').includes('held:') && Date.now() < end;) await new Promise((r) => setTimeout(r, 100));
    process.kill(-child.pid, 'SIGINT');
    if (running) setTimeout(() => running.close(), 1000);
    assert.deepEqual(await ended, { code: 1, signal: null }, `${step}: ${out}`);
    assert.deepEqual(readTrace(), expected, `${step}: ${out}`);
    assert.equal(readStatus().state, state);
    assert.match(out, step === 'prepare' ? /Not updated; the dashboard was not stopped: interrupted \(SIGINT\)/ : /Not updated: the update was rolled back: interrupted \(SIGINT\)/);
    assert.ok(samePathOf(coreLink, oldCore), step);
    fs.rmSync(path.join(ws, '.dodd/updates/txn'), { recursive: true, force: true });
  }
  fs.unlinkSync(holdIn);
  write(failBuild, '');
  await new Promise((r) => setTimeout(r, 2500)); // the fixture dashboard closes its port
}

flipLink(coreLink, oldCore);
fs.unlinkSync(failBuild);
write(trace, '');
const buildSuccess = runUpdater('--expected-plan', reviewedPlan);
assert.equal(buildSuccess.status, 0, buildSuccess.stderr + JSON.stringify(readStatus()));
assert.deepEqual(readTrace(), ['stop:1.0.0', 'upgrade', 'check:2.0.0', 'build:2.0.0', 'check:2.0.0', 'start:2.0.0']);
assert.equal(readStatus().state, 'updated');
assert.match(buildSuccess.stdout, /^Dodd update: workspace .*, port \d+\. Log: /m);
assert.match(buildSuccess.stdout, /\nUpdated\.\n  changed: core 1\.0\.0 -> 2\.0\.0\n/);
assert.match(buildSuccess.stdout, /\n  Dodd's rules: a made-up line\.\n  Dodd's rules, by hand: a made-up step\.\n  log: /);
assert.deepEqual(readStatus().rules, ["Dodd's rules: a made-up line.", "Dodd's rules, by hand: a made-up step."], 'for the dashboard, without the row of doctor');
assert.ok(buildSuccess.stdout.includes(`core folder: ${fs.realpathSync.native(newCore)} (was ${fs.realpathSync.native(oldCore)})`), buildSuccess.stdout);
assert.ok(buildSuccess.stdout.includes(`log: ${readStatus().log}`), buildSuccess.stdout);
assert.ok(buildSuccess.stdout.includes(`roll back: dodd stop --port ${port}, then dodd rollback --yes --port ${port}, then dodd start --port ${port}`), buildSuccess.stdout);
// A status file that can't be written (a full or read-only disk): the update still ends well and says so.
flipLink(coreLink, oldCore);
fs.rmSync(statusFile);
fs.mkdirSync(path.join(statusFile, 'in-the-way'), { recursive: true });
write(trace, '');
const unwritten = runUpdater();
fs.rmSync(statusFile, { recursive: true });
assert.equal(unwritten.status, 0, unwritten.stdout + unwritten.stderr);
assert.equal(readTrace().at(-1), 'start:2.0.0');
assert.match(unwritten.stdout, /\nUpdated\.\n[^]*updates could not be written \(E\w+\): free some space or make it writable\. The log is not complete\./);
assert.match(driftedUpdate.stdout, /Not updated, nothing was stopped: no plan: The upgrade plan changed after preflight/);
// The Windows restart: a minimised window that closes with the dashboard (no start.bat cmd /k reopen).
const updaterSource = fs.readFileSync(path.join(root, 'ops/scripts/update.mjs'), 'utf8');
assert.match(updaterSource, /'start', '"Dodd dashboard"', '\/min', 'cmd\.exe', '\/d', '\/c', '\.\\\\start\.bat'/);
assert.match(updaterSource, /env: \{ \.\.\.restartEnv, DODD_CONSOLE: '1' \}/);
// Its output goes to the restart log; ^ keeps the redirection away from the START broker (it would take it otherwise).
assert.ok(updaterSource.includes("`1^>^>\".dodd\\\\updates\\\\${restartLogName}\"`, '2^>^&1']"), 'the restart output goes to the restart log');

write(path.join(ws, 'dodd.config.yaml'), 'instance:\n  name: fixture\n  kind: personal\n  staging: true\n');
assert.equal((await launchStrategy(ws, root)).name, 'staging');
assert.deepEqual(hostTools('linux', 'x64').stop, []); // it reads /proc
assert.deepEqual(hostTools('darwin', 'arm64').stop, ['lsof', 'ps']);
assert.deepEqual(hostTools('win32', 'x64').stop, [windowsPowerShell()]);
assert.deepEqual([process.execPath, `${process.execPath}-gone`].map((f) => available(f, { PATH: '' })), [true, false], 'a full path is looked at as it stands');
assert.throws(() => hostTools('freebsd', 'x64'), /unsupported-platform/);

// A start that has to fetch SQLite's program file first: the restart waits for that one start, longer than all its attempts
// together; and a fetch that failed ends it at once with the reason. The fake start says the lines of ensure-native.mjs.
{
  const says = fs.readFileSync(path.join(root, 'ops/scripts/ensure-native.mjs'), 'utf8');
  for (const words of ['Fetching the SQLite file', 'better-sqlite3 is ready', 'better-sqlite3 still does not load']) assert.ok(says.includes(`"[ensure-native] ${words}`), `update.mjs looks for: ${words}`);
  const fetchWs = path.join(tmp, 'fetch workspace');
  const fetchCore = path.join(tmp, 'fetch core');
  const fake = path.join(tmp, 'fetching-dashboard.mjs');
  write(path.join(fetchWs, 'content', '.keep'), '');
  write(path.join(fetchCore, 'apps/control-plane/stop-running.mjs'), 'process.exitCode = 0;\n');
  write(fake, [
    "import net from 'node:net';",
    "const port = Number(process.argv[process.argv.indexOf('--port') + 1]);",
    "const old = process.env.DODD_FIXTURE_FETCH === 'old';",
    "console.log('[ensure-native] ' + (old ? 'better-sqlite3 cannot load on this Node runtime; fetching its prebuilt binary.' : 'Fetching the SQLite file for this Node version (two minutes at most).'));",
    "if (process.env.DODD_FIXTURE_FETCH === 'fails') {",
    "  console.error('[ensure-native] x.tar.gz could not be fetched: the download stopped before its end.\\n[ensure-native] gave up after 3 tries and 50 s.\\n[ensure-native] better-sqlite3 still does not load. You can build it from source in');",
    "  process.exit(1);",
    "}",
    "if (process.env.DODD_FIXTURE_FETCH === 'crashes') { console.error('[ensure-native] better-sqlite3 still does not load. You can build it from source in'); process.exit(1); }",
    "if (process.env.DODD_FIXTURE_FETCH === 'dies') process.kill(process.pid, 'SIGKILL');",
    "setTimeout(() => { console.log('[ensure-native] better-sqlite3 is ready.'); const srv = net.createServer((c) => c.end()); srv.once('error', () => process.exit(0));",
    "  srv.listen(port, '127.0.0.1', () => setTimeout(() => srv.close(() => process.exit(0)), 4000)); }, old ? 5000 : 12000);", ''].join('\n'));
  if (process.platform === 'win32') write(path.join(fetchWs, 'start.bat'), `@echo off\r\n"${process.execPath}" "${fake}" %*\r\n`);
  else { write(path.join(fetchWs, 'start.sh'), `#!/bin/sh\nexec "${process.execPath}" "${fake}" "$@"\n`); fs.chmodSync(path.join(fetchWs, 'start.sh'), 0o755); }
  const updates = path.join(fetchWs, '.dodd/updates');
  const restart = async (fetch) => {
    fs.rmSync(updates, { recursive: true, force: true });
    const port = await freePort();
    const r = spawnSync(process.execPath, [path.join(root, 'ops/scripts/update.mjs'), '--ws', fetchWs, '--core', fetchCore, '--port', String(port), '--restart-only'],
      { cwd: tmp, encoding: 'utf8', timeout: 90000, env: { ...process.env, DODD_UPDATE_START_WAIT_MS: '3000', DODD_HOME: '', DODD_FIXTURE_FETCH: fetch } });
    return { ...r, starts: fs.readdirSync(updates).filter((n) => /-restart-\d+\.log$/.test(n)).length };
  };
  const failed = await restart('fails');
  assert.equal(failed.status, 1, failed.stdout + failed.stderr);
  assert.match(failed.stdout, /Restart failed: .*without SQLite's program file: x\.tar\.gz could not be fetched: the download stopped before its end\. gave up after 3 tries and 50 s\. The output is in /);
  assert.equal(failed.starts, 1, 'a start without the file is not tried again');
  const crashed = await restart('crashes');
  assert.match(crashed.stdout, /Restart failed: .*without SQLite's program file: better-sqlite3 still does not load\. The output is in /);
  assert.equal(crashed.starts, 1, 'a fetch that failed without a reason is not taken for one that goes on');
  if (process.platform !== 'win32') { // `start` on Windows doesn't tell that the start has ended
    const began = Date.now();
    const died = await restart('dies');
    assert.equal(died.status, 1, died.stdout + died.stderr);
    assert.ok(Date.now() - began < 30000, 'a start that died during the fetch is not waited for as if it went on');
  }
  const old = await restart('old');
  assert.equal(old.status, 0, old.stdout + old.stderr);
  assert.match(old.stdout, /The start fetches SQLite's program file first/, "the words of an older version's start");
  assert.equal(old.starts, 1);
  await new Promise(r => setTimeout(r, 5000)); // as below: it holds its log
  const slow = await restart('slow');
  assert.equal(slow.status, 0, slow.stdout + slow.stderr);
  assert.match(slow.stdout, /The start fetches SQLite's program file first \(two minutes at most\)\.\n[^]*Restarted the dashboard on port \d+\./);
  assert.equal(slow.starts, 1, 'no second start beside one that fetches');
  await new Promise(r => setTimeout(r, 5000)); // the fixture dashboard ends before its folder goes
}

// Windows, the real START path: a restart whose first attempt is still starting when the next one begins.
// Each attempt's cmd holds its own log open as long as its dashboard runs, so attempt 2 must not touch
// attempt 1's file (it failed with EBUSY before). A short wait (DODD_UPDATE_START_WAIT_MS, tests only) puts the
// slow fake start.bat past the retry boundary; its first copy listens after 6 s and the update succeeds.
if (process.platform === 'win32') {
  const slowWs = path.join(tmp, 'slow workspace');
  const slowCore = path.join(tmp, 'slow core');
  const fake = path.join(tmp, 'slow-dashboard.mjs');
  write(path.join(slowWs, 'content', '.keep'), '');
  write(path.join(slowCore, 'apps/control-plane/stop-running.mjs'), 'process.exitCode = 0;\n');
  write(fake, [
    "import net from 'node:net';",
    "const port = Number(process.argv[process.argv.indexOf('--port') + 1]);",
    "console.log('slow fixture dashboard starting on ' + port);",
    "setTimeout(() => { const srv = net.createServer((c) => c.end()); srv.once('error', () => process.exit(0));",
    "  srv.listen(port, '127.0.0.1', () => setTimeout(() => srv.close(() => process.exit(0)), 4000)); }, 6000);", ''].join('\n'));
  write(path.join(slowWs, 'start.bat'), `@echo off\r\n"${process.execPath}" "${fake}" %*\r\n`);
  const slowPort = await freePort();
  const slow = spawnSync(process.execPath, [path.join(root, 'ops/scripts/update.mjs'), '--ws', slowWs, '--core', slowCore, '--port', String(slowPort), '--restart-only'],
    { cwd: tmp, encoding: 'utf8', timeout: 90000, env: { ...process.env, DODD_UPDATE_START_WAIT_MS: '2500', DODD_HOME: '' } });
  const logs = fs.readdirSync(path.join(slowWs, '.dodd/updates')).filter((n) => /-restart-\d+\.log$/.test(n)).sort();
  assert.equal(slow.status, 0, slow.stdout + slow.stderr);
  assert.match(slow.stdout, /Restarted the dashboard on port \d+\./);
  const names = logs.map((n) => n.replace(/^.*-(restart-\d+\.log)$/, '$1'));
  assert.ok(names.length >= 2 && names.every((n, i) => n === `restart-${i + 1}.log`), `one log per attempt, a retry included: ${names}`);
  for (const n of logs) assert.match(fs.readFileSync(path.join(slowWs, '.dodd/updates', n), 'utf8'), /slow fixture dashboard starting/, n);
  assert.ok(slow.stdout.includes(`dashboard output: ${path.join(slowWs, '.dodd/updates', logs.at(-1))}`), 'the outcome names the last attempt\'s log');
  // Let both fixture dashboards (and their minimised windows) finish before the temp folder goes.
  for (let i = 0; i < 60 && fs.readdirSync(path.join(slowWs, '.dodd/updates')).length && await new Promise(r => { const c = net.connect(slowPort, '127.0.0.1'); c.once('connect', () => { c.destroy(); r(true); }); c.once('error', () => r(false)); }); i++) await new Promise(r => setTimeout(r, 250));
  await new Promise(r => setTimeout(r, 7000));
}

console.log('dodd action selftest: plans, launchers, adapters, staging, updater build and credential isolation, and Windows console transport passed');
