#!/usr/bin/env node
// Real launcher/coordinator entry points in disposable copies. Preparation is
// stubbed, and the stock port literal is mapped to an ephemeral fixture port.
// --baseline <commit|source-fixture> --case competition|listener|metadata|coordinator replays a negative control.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { listenerPids, ownerFile, processSnapshot, registerDashboardOwner, sameProcess } from './lib/dashboard-ownership.mjs';
import { freePort } from './lib/free-port.mjs';
import { readJson, writeJsonAtomic } from '../../packages/core-lib/src/scheduler-lease.mjs';

const CORE = fileURLToPath(new URL('../../', import.meta.url));
const args = process.argv.slice(2);
const option = (name) => args.includes(name) ? args[args.indexOf(name) + 1] : null;
const baseline = option('--baseline'), selected = option('--case');
const baselineDirectory = baseline && fs.existsSync(baseline) && fs.statSync(baseline).isDirectory();
const source = (file) => baseline
  ? baselineDirectory ? fs.readFileSync(path.join(baseline, file), 'utf8')
    : execFileSync('git', ['show', `${baseline}:${file}`], { cwd: CORE, encoding: 'utf8' })
  : fs.readFileSync(path.join(CORE, file), 'utf8');
const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'dodd-launcher-ownership-')));
const children = [];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const until = async (fn, ms = 20000) => {
  const end = Date.now() + ms;
  do { if (await fn()) return true; await sleep(100); } while (Date.now() < end);
  return false;
};
const listening = (port) => new Promise((resolve) => {
  const socket = net.connect(port, '127.0.0.1');
  socket.once('connect', () => { socket.destroy(); resolve(true); });
  socket.once('error', () => resolve(false));
});
const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const alive = (child) => child.exitCode === null && child.signalCode === null;
let passed = 0;
function check(label, value, detail = '') { assert.ok(value, `${label}: ${detail}`); passed++; console.log(`ok ${label}`); }
function launch(argv, env = {}) {
  const clean = { ...process.env }; delete clean.DODD_HOME; delete clean.JARVIS_HOME;
  const child = spawn(process.execPath, argv, { env: { ...clean, ...env }, windowsHide: true, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'] });
  child.output = '';
  child.once('close', () => { child.closed = true; });
  child.stdout.on('data', (data) => { child.output += data; }); child.stderr.on('data', (data) => { child.output += data; });
  children.push(child);
  return child;
}
function capture(child) {
  const rows = processSnapshot();
  const descends = (row) => {
    const seen = new Set();
    while (row && !seen.has(row.pid)) {
      if (row.pid === child.pid) return true;
      seen.add(row.pid);
      const parent = rows.get(row.ppid);
      row = parent && parent.born <= row.born ? parent : null;
    }
    return false;
  };
  child.targets = [...rows.values()].filter(descends);
}
async function cleanup(child) {
  // Only known fixture identities. Capture before killing a launcher so detached
  // supervisor roles are cleaned even if their parent exits first.
  if (alive(child)) capture(child);
  const targets = child.targets ?? [];
  if (!targets.length) return;
  const current = processSnapshot();
  for (const row of targets) {
    if (!sameProcess(row, current.get(row.pid))) continue;
    if (process.platform === 'win32') spawnSync('taskkill.exe', ['/PID', String(row.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    else { try { process.kill(row.pid, 'SIGKILL'); } catch (error) { if (error.code !== 'ESRCH') throw error; } }
  }
  await until(() => !alive(child), 5000);
}
async function result(child) { await until(() => !alive(child)); return { status: child.exitCode, output: child.output }; }
async function stop(ws, port, { ps1 = false } = {}) {
  const file = path.join(CORE, 'apps/control-plane/stop-running.mjs');
  const argv = process.platform === 'win32' && ps1
    ? ['powershell.exe', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', file.replace(/mjs$/, 'ps1'), '-Port', String(port), '-Ws', ws]
    : [process.execPath, file, '--port', String(port), '--ws', ws];
  const env = { ...process.env }; delete env.DODD_HOME; delete env.JARVIS_HOME;
  return new Promise((resolve) => {
    const child = spawn(argv[0], argv.slice(1), { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = ''; child.stdout.on('data', (d) => { output += d; }); child.stderr.on('data', (d) => { output += d; });
    child.on('exit', (status) => resolve({ status, output }));
  });
}
function copyOwnership(root) {
  for (const file of ['ops/scripts/lib/dashboard-ownership.mjs', 'packages/core-lib/src/scheduler-lease.mjs', 'packages/core-lib/src/locks.mjs', 'packages/core-lib/src/mcp-bridge-env.mjs']) write(path.join(root, file), source(file));
  if (!baseline) for (const name of ['launch-port', 'next-project']) write(path.join(root, `ops/scripts/lib/${name}.mjs`), source(`ops/scripts/lib/${name}.mjs`));
  if (!baseline) for (const file of ['packages/core-lib/src/core-dist.mjs', 'ops/scripts/lib/doctor-artifact.mjs', 'ops/scripts/lib/release-artifact.mjs', 'ops/scripts/lib/native-repair.mjs']) write(path.join(root, file), source(file));
}
async function fixture(name) {
  const root = path.join(tmp, name), ws = path.join(root, 'workspace with spaces'), core = path.join(root, 'core');
  const port = await freePort();
  fs.mkdirSync(path.join(ws, 'content'), { recursive: true }); copyOwnership(core);
  const owner = path.join(core, 'ops/scripts/lib/dashboard-ownership.mjs');
  write(owner, fs.readFileSync(owner, 'utf8').replace('export function processSnapshot() {', `export function processSnapshot() {
    if (process.env.DODD_FIXTURE_METADATA === 'missing') return new Map();
    if (process.env.DODD_FIXTURE_METADATA === 'failed') throw new Error('fixture metadata unavailable');`));
  const entry = source('ops/scripts/start-dashboard.mjs');
  if (baseline) assert.equal(entry.split('registerDashboardOwner(workspace, 38472)').length, 2, 'one stock port mapping');
  write(path.join(core, 'ops/scripts/start-dashboard.mjs'), baseline ? entry.replace('registerDashboardOwner(workspace, 38472)', `registerDashboardOwner(workspace, ${port})`) : entry);
  write(path.join(core, 'ops/scripts/ensure-native.mjs'), 'console.log("fixture native preparation");');
  const listener = path.join(root, 'listener.mjs');
  write(listener, `import fs from 'node:fs'; import net from 'node:net';
    const start = () => { if (process.env.DODD_FIXTURE_GATE && !fs.existsSync(process.env.DODD_FIXTURE_GATE)) return setTimeout(start, 25); net.createServer().listen(${port}, '127.0.0.1'); }; start();`);
  write(path.join(core, 'apps/control-plane/node_modules/next/dist/bin/next'), `require(${JSON.stringify(listener)});`);
  write(path.join(core, 'ops/scripts/lib/pnpm.mjs'), `import { spawnSync } from 'node:child_process';
    export function runPnpm(args, {env} = {}) { if (args[0] === 'install') return 0; return spawnSync(process.execPath, [${JSON.stringify(listener)}], {env, stdio:'inherit'}).status ?? 1; }`);
  const supervised = pathToFileURL(path.join(CORE, 'ops/scripts/lib/supervised-start.mjs')).href;
  const roles = pathToFileURL(path.join(CORE, 'ops/scripts/lib/service-roles.mjs')).href;
  write(path.join(core, 'ops/scripts/lib/supervised-start.mjs'), `import { startSupervised as actual } from ${JSON.stringify(supervised)}; import { standinRole } from ${JSON.stringify(roles)};
    export function startSupervised(options) { return actual({...options, roles:[{...standinRole({kind:'web',workspace:options.dashboardEnv.DODD_HOME,port:${port}}),verifiable:false}], supervisorOptions:{stopGraceMs:1000}}); }`);
  return { root, ws, core, port, entry: path.join(core, 'ops/scripts/start-dashboard.mjs') };
}
function start(fx, mode = 'direct', metadata = 'available', gate = '') {
  return launch([fx.entry, ...(!baseline ? ['--port', String(fx.port)] : [])], { DODD_HOME: fx.ws, DODD_SUPERVISOR: mode === 'direct' ? '0' : '1', DODD_FIXTURE_METADATA: metadata, DODD_FIXTURE_GATE: gate });
}
// Under the supervisor an answer on the port is not yet the web role: the supervisor binds the port itself for a
// moment to see that it is free, and a connection made then finds nothing there on the next look. Its status file
// says when the role is up.
async function ready(fx, child, mode = 'direct') {
  const up = async () => (mode !== 'supervised' || readJson(path.join(fx.ws, '.dodd/run/status.json'))?.roles?.web?.state === 'ready') && listening(fx.port);
  const ok = await until(async () => !alive(child) || await up());
  if (alive(child)) capture(child);
  else await until(() => child.closed, 5000); // 'exit' can come before the last output; a child left holding the pipes must not hang this
  check('actual launcher entry starts a listener', ok && alive(child) && await up(), `exit ${child.exitCode ?? child.signalCode ?? 'none'}\n${child.output}`);
}

try {
  if (!selected || selected === 'competition') {
    const fx = await fixture('competition');
    const gateA = path.join(fx.root, 'gate-a'), gateB = path.join(fx.root, 'gate-b');
    const first = start(fx, 'direct', 'available', gateA);
    check('first entry registers before listener startup', await until(() => !!readJson(ownerFile(fx.ws))), first.output);
    const receipt = readJson(ownerFile(fx.ws)); capture(first);
    const second = start(fx, 'direct', 'available', gateB);
    check('contending entry reaches direct runtime', await until(() => second.output.includes('starting the dashboard directly') || !alive(second)), second.output);
    capture(second);
    check('contender does not overwrite valid live receipt', readJson(ownerFile(fx.ws))?.nonce === receipt.nonce);
    write(gateA, 'go'); await ready(fx, first);
    write(gateB, 'go'); const lost = await result(second);
    check('failed contender cleanup preserves winner and listener', lost.status !== null && lost.status !== 0 && readJson(ownerFile(fx.ws))?.nonce === receipt.nonce && await listening(fx.port), lost.output);
    // Missing metadata for an existing live owner cannot authorize takeover.
    const selfRow = processSnapshot().get(process.pid);
    const onlySelf = () => new Map([[process.pid, selfRow]]);
    const unknown = registerDashboardOwner(fx.ws, fx.port, { snapshot: onlySelf }); unknown();
    check('unobservable live claimant is preserved', !unknown.claimed && readJson(ownerFile(fx.ws))?.nonce === receipt.nonce);
    const invalidMetadata = () => new Map([[process.pid, selfRow], [receipt.owner.pid, { pid: receipt.owner.pid, birth: null, born: null }]]);
    const invalid = registerDashboardOwner(fx.ws, fx.port, { snapshot: invalidMetadata }); invalid();
    check('invalid metadata cannot displace a live claimant', !invalid.claimed && readJson(ownerFile(fx.ws))?.nonce === receipt.nonce);
    let r = await stop(fx.ws, fx.port, { ps1: true });
    check('winning receipt still stops its own listener', r.status === 0 && !await listening(fx.port), r.output);
    await until(() => !alive(first));
    writeJsonAtomic(ownerFile(fx.ws), receipt); // known dead owner, same recycled port
    const third = start(fx); await ready(fx, third);
    check('later successful entry replaces a dead owner by identity', readJson(ownerFile(fx.ws))?.owner.pid === third.pid);
    r = await stop(fx.ws, fx.port); check('later claimant remains stoppable', r.status === 0, r.output);
    for (const [label, value] of [['invalid', { schema: 99 }], ['reused', { ...receipt, owner: { ...receipt.owner, pid: process.pid, birth: 'old-creation-identity' } }]]) {
      writeJsonAtomic(ownerFile(fx.ws), value);
      const claim = registerDashboardOwner(fx.ws, fx.port);
      check(`${label} ownership is safely replaced`, claim.claimed && readJson(ownerFile(fx.ws))?.owner.pid === process.pid);
      claim();
    }
    write(ownerFile(fx.ws), '{');
    const partial = registerDashboardOwner(fx.ws, fx.port); partial();
    check('fresh unreadable registration is not overwritten', !partial.claimed && fs.readFileSync(ownerFile(fx.ws), 'utf8') === '{');
    fs.rmSync(ownerFile(fx.ws));
    const worker = path.join(fx.root, 'register.mjs'), startGate = path.join(fx.root, 'register-go');
    write(worker, `import fs from 'node:fs'; import {registerDashboardOwner} from ${JSON.stringify(pathToFileURL(path.join(fx.core, 'ops/scripts/lib/dashboard-ownership.mjs')).href)};
      const wait = async file => { while (!fs.existsSync(file)) await new Promise(r=>setTimeout(r,10)); };
      await wait(process.argv[2]); const release=registerDashboardOwner(${JSON.stringify(fx.ws)},${fx.port});
      console.log(release.claimed ? 'claimed' : 'held'); await wait(process.argv[3]); release();`);
    const finish = [path.join(fx.root, 'finish-0'), path.join(fx.root, 'finish-1')];
    const racers = finish.map((gate) => launch([worker, startGate, gate]));
    write(startGate, 'go');
    check('simultaneous exclusive registrations elect exactly one claimant', await until(() => racers.every((c) => /claimed|held/.test(c.output))) && racers.filter((c) => c.output.includes('claimed')).length === 1);
    racers.forEach(capture);
    const winner = racers.findIndex((c) => c.output.includes('claimed')), loser = 1 - winner;
    const winningNonce = readJson(ownerFile(fx.ws))?.nonce;
    write(finish[loser], 'go'); await result(racers[loser]);
    check('racing loser cleanup leaves the winning receipt', readJson(ownerFile(fx.ws))?.nonce === winningNonce);
    write(finish[winner], 'go'); await result(racers[winner]);
    check('racing winner cleanup releases only its receipt', !fs.existsSync(ownerFile(fx.ws)));
  }

  if (!selected || selected === 'listener') {
    // Next names its server `next-server (v16.2.0)`, and Linux cuts a name after 15 characters: `next-server (v1`.
    const port = await freePort();
    const child = launch(['-e', `process.title = 'next-server (v16.2.0)'; require('node:http').createServer().listen(${port}, '127.0.0.1')`]);
    check('a listener with Next\'s process name starts', await until(() => listening(port)), child.output);
    check('the listener is found by its port, whatever its name', listenerPids(port).join() === String(child.pid), `${listenerPids(port)} instead of ${child.pid}`);
    await cleanup(child);
    check('a free port has no listener', await until(() => listenerPids(port).length === 0));
    // A server that closes while it is looked up is gone, not unreadable: `stop` looks right after it ended one.
    const closing = launch(['-e', `const next = () => { const s = require('node:net').createServer().listen(${port}, '127.0.0.1', () => setTimeout(() => s.close(next), 250)); }; next()`]);
    await until(() => listening(port));
    let lookups = 0;
    try { for (; lookups < 100; lookups += 1) listenerPids(port); } catch { /* counted */ }
    check('a listener that closes during the look is no error', lookups === 100, `failed at look ${lookups + 1}`);
    await cleanup(closing);
  }

  if (!selected || selected === 'metadata') {
    const cases = [];
    for (const metadata of ['available', 'missing', 'failed']) for (const mode of ['direct', 'supervised']) cases.push([metadata, mode]);
    await Promise.all(cases.map(async ([metadata, mode]) => {
      const fx = await fixture(`${metadata}-${mode}`), child = start(fx, mode, metadata);
      await ready(fx, child, mode);
      if (mode === 'supervised') check('actual entry uses the cooperative supervisor', await until(() => readJson(path.join(fx.ws, '.dodd/run/status.json'))?.roles?.web?.state === 'ready'), child.output);
      check(`${metadata} metadata claims only when available (${mode})`, !!readJson(ownerFile(fx.ws)) === (metadata === 'available'));
      if (metadata !== 'available') {
        check('entry explains unavailable fallback without aborting', child.output.includes('fallback stop unavailable'), child.output);
        const tokenFile = path.join(fx.ws, '.dodd/run/control-token');
        const token = mode === 'supervised' ? fs.readFileSync(tokenFile) : null;
        if (token) fs.rmSync(tokenFile);
        const refused = await stop(fx.ws, fx.port);
        check(`unclaimed ${mode} fallback refuses and preserves listener`, refused.status === 2 && alive(child) && await listening(fx.port), refused.output);
        if (token) write(tokenFile, token);
      }
      if (metadata === 'available' || mode === 'supervised') {
        const r = await stop(fx.ws, fx.port);
        check(`${metadata} ${mode} entry stops through its supported path`, r.status === 0 && !await listening(fx.port), r.output);
      } else await cleanup(child);
    }));
  }

  if (!selected || selected === 'coordinator') {
    const fx = await fixture('coordinator'), owner = start(fx); await ready(fx, owner);
    const target = path.join(fx.root, 'coordinator-core'); copyOwnership(target);
    for (const suffix of ['mjs', 'ps1']) write(path.join(target, `apps/control-plane/stop-running.${suffix}`), source(`apps/control-plane/stop-running.${suffix}`));
    write(path.join(target, 'ops/scripts/upgrade.mjs'), `if (process.argv.includes('--check')) console.log(JSON.stringify({core:{current:'1.0.0',target:'2.0.0'},packs:[]})); else if (process.argv.includes('prepare')) console.log('{"txn":"fixture-txn"}'); else if (process.argv.includes('commit')) process.exit(1);`);
    const standalone = path.join(fx.root, 'standalone-update.mjs'); write(standalone, source('ops/scripts/update.mjs'));
    const update = launch([standalone, '--ws', fx.ws, '--core', target, '--port', String(fx.port)]);
    const r = await result(update);
    const outcome = readJson(path.join(fx.ws, '.dodd/updates/status.json'));
    check('standalone coordinator forwards explicit workspace to actual stock stop', r.status === 1 && !await listening(fx.port) && await until(() => !alive(owner)), `${r.output}\n${outcome?.error}`);
    check('coordinator fixture reaches only its harmless failed upgrade/restart', outcome?.state === 'failed');
  }
  console.log(`launcher-ownership selftest: ${passed}/${passed} passed (${process.platform}/${process.arch})`);
} finally {
  for (const child of children) await cleanup(child);
  fs.rmSync(tmp, { recursive: true, force: true });
}
