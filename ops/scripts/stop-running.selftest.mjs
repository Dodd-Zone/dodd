#!/usr/bin/env node
// Public stop entry points, real owned processes, disposable workspaces/ports.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as ownership from './lib/dashboard-ownership.mjs';
import { alreadyRunning, dashboardState } from './lib/background.mjs';
import { collectStatus } from './lib/status-command.mjs';
import { ownerFile, parseNetstatListeners, processSnapshot, proveDashboardOwner, recheckDashboardOwner, registerDashboardOwner, sameProcess, terminateOwnedDashboard } from './lib/dashboard-ownership.mjs';
import { freePort } from './lib/free-port.mjs';
import { place } from '../../packages/core-lib/src/lock-owner.mjs';
import { readJson, writeJsonAtomic } from '../../packages/core-lib/src/scheduler-lease.mjs';
import { installContractPack } from '../../packages/core-lib/src/fixtures/contract-pack-fixture.mjs';
import { processIdentity } from './pack-services.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const STOP = path.resolve(HERE, '../../apps/control-plane/stop-running.mjs');
const FIXTURE = path.join(HERE, 'fixtures/dashboard-owner.mjs');
const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'dodd-stop-running-')));
const children = new Set();
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const until = async (fn, ms = 15000) => {
  const end = Date.now() + ms;
  do { if (await fn()) return true; await sleep(100); } while (Date.now() < end);
  return false;
};
const listening = (port) => new Promise((resolve) => {
  const s = net.connect(port, '127.0.0.1');
  s.once('connect', () => { s.destroy(); resolve(true); });
  s.once('error', () => resolve(false));
});
let passed = 0;
function check(name, ok, detail = '') { assert.ok(ok, `${name}: ${detail}`); passed++; console.log(`ok ${name}`); }
function workspace(name) {
  const ws = path.join(tmp, name);
  fs.mkdirSync(path.join(ws, 'content'), { recursive: true });
  return ws;
}
function launch(args) {
  const env = { ...process.env };
  // No live workspace inherited by a fixture or the stop entry point.
  delete env.DODD_HOME; delete env.JARVIS_HOME;
  const child = spawn(process.execPath, args, { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32' });
  child.output = '';
  child.stdout.on('data', (data) => { child.output += data; });
  child.stderr.on('data', (data) => { child.output += data; });
  children.add(child);
  return child;
}
const alive = (child) => child.exitCode === null && child.signalCode === null;
async function cleanup(child) {
  if (!alive(child)) return;
  // Only fixture processes that this test spawned; never a port/name lookup.
  if (process.platform === 'win32') spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
  else { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* exited */ } }
  await until(() => !alive(child));
}
async function stop(ws, port, extra = [], { ps1 = false, node = [] } = {}) {
  const usePs1 = process.platform === 'win32' && ps1;
  const args = usePs1
    ? ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', STOP.replace(/mjs$/, 'ps1'), '-Port', String(port), '-Ws', ws]
    : [...node, STOP, '--port', String(port), '--ws', ws, ...extra];
  return await new Promise((resolve, reject) => {
    const env = { ...process.env }; delete env.DODD_HOME; delete env.JARVIS_HOME;
    const child = spawn(usePs1 ? 'powershell.exe' : process.execPath, args, { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    child.stdout.on('data', (d) => { output += d; }); child.stderr.on('data', (d) => { output += d; });
    child.on('error', reject); child.on('exit', (status) => resolve({ status, output }));
  });
}
async function owned(mode, name) {
  const ws = workspace(name), port = await freePort();
  const child = launch([FIXTURE, mode, ws, String(port)]);
  check(`${name} fixture listens`, await until(() => listening(port)), child.output);
  if (mode === 'supervised') check(`${name} supervisor ready`, await until(() => readJson(path.join(ws, '.dodd/run/status.json'))?.roles?.scheduler?.state === 'ready'), child.output);
  return { ws, port, child };
}

try {
  // Deterministic identity reuse/action races without ever sending a real signal.
  const row = (pid, ppid, birth, born) => ({ pid, ppid, birth, born });
  const root = row(100, 1, 'root-start', 1), web = row(101, 100, 'web-start', 2);
  const rows = new Map([[100, root], [101, web]]);
  const record = { schema: 1, kind: 'stock-dashboard-launcher', workspace: '<fixture>', port: 12345, owner: root };
  const input = { record, workspace: '<fixture>', port: 12345, listeners: [101], rows, callerPid: 999 };
  const proof = proveDashboardOwner(input);
  check('matching current ownership proves the tree', proof?.root === 100);
  for (const [name, changed] of [
    ['missing receipt', { record: null }], ['wrong workspace', { workspace: '<other>' }],
    ['wrong port', { port: 12346 }], ['reused root pid', { rows: new Map([[100, { ...root, birth: 'reused' }], [101, web]]) }],
    ['reused parent newer than child', { rows: new Map([[100, { ...root, born: 3 }], [101, web]]) }],
    ['foreign IPv6 co-listener', { listeners: [101, 102] }], ['caller ancestor', { callerPid: 101 }],
  ]) check(`${name} refuses`, !proveDashboardOwner({ ...input, ...changed }));
  const replaced = { ...proof, listeners: [{ ...web, birth: 'reused-listener' }] };
  check('last-action reused listener refuses', !recheckDashboardOwner(proof, () => replaced));
  check('last-action missing ownership sends no signal', !terminateOwnedDashboard(proof, () => null));
  check('same pid with different start is not the same process', !sameProcess(web, { ...web, birth: 'other-start' }));

  const writerWs = workspace('receipt-writer'), writerPort = await freePort();
  const releaseFirst = registerDashboardOwner(writerWs, writerPort);
  const written = readJson(ownerFile(writerWs));
  check('receipt writer binds workspace port and actual OS identity', written.workspace === writerWs && written.port === writerPort && sameProcess(written.owner, processSnapshot().get(process.pid)));
  const releaseSecond = registerDashboardOwner(writerWs, writerPort);
  check('second registration cannot replace a live current claimant', !releaseSecond.claimed && readJson(ownerFile(writerWs)).nonce === written.nonce);
  releaseSecond();
  check('losing registration cleanup preserves the claimant', readJson(ownerFile(writerWs))?.nonce === written.nonce);
  releaseFirst();
  check('current launcher cleanup removes its receipt', !fs.existsSync(ownerFile(writerWs)));

  const sentinelPort = await freePort();
  const sentinel = launch([FIXTURE, 'listener', workspace('sentinel'), String(sentinelPort)]);
  check('unrelated sentinel listens', await until(() => listening(sentinelPort)));
  for (const tag of ['generic-service', 'next dev control-plane start-dashboard']) {
    const ws = workspace(tag.startsWith('generic') ? 'foreign-generic' : 'foreign-next'), port = await freePort();
    const foreign = launch([FIXTURE, 'listener', ws, String(port), tag]);
    check(`${tag} listens`, await until(() => listening(port)));
    const r = await stop(ws, port, ['--match', 'next|control-plane']);
    check(`${tag} refuses and preserves the listener`, r.status === 2 && await listening(port) && alive(foreign), r.output);
    // A receipt for a different owned tree cannot authorize this listener.
    const other = await owned('direct', tag.startsWith('generic') ? 'other-generic' : 'other-next');
    writeJsonAtomic(ownerFile(ws), { ...readJson(ownerFile(other.ws)), workspace: ws, port });
    const stale = await stop(ws, port);
    check(`${tag} refuses unrelated live ownership`, stale.status === 2 && await listening(port) && alive(other.child), stale.output);
    await cleanup(other.child); await cleanup(foreign);
  }

  const direct = await owned('direct', 'direct');
  const original = readJson(ownerFile(direct.ws));
  for (const [name, change] of [
    ['wrong workspace receipt', { workspace: workspace('other-workspace') }],
    ['wrong port receipt', { port: await freePort() }],
    ['stale creation identity', { owner: { ...original.owner, birth: 'old-process-identity' } }],
    ['dead owner receipt', { owner: { ...original.owner, pid: 2147483647 } }],
    ['malformed receipt', { schema: 99 }],
  ]) {
    writeJsonAtomic(ownerFile(direct.ws), { ...original, ...change });
    const r = await stop(direct.ws, direct.port);
    check(`${name} preserves owned listener`, r.status === 2 && await listening(direct.port) && alive(direct.child), r.output);
  }
  writeJsonAtomic(ownerFile(direct.ws), original);
  let r = await stop(direct.ws, direct.port, [], { ps1: true });
  check('direct blocking launcher fallback stops its owned tree', r.status === 0 && await until(async () => !await listening(direct.port)) && await until(() => !alive(direct.child)), r.output);

  const reusedPort = launch([FIXTURE, 'listener', direct.ws, String(direct.port), 'next']);
  check('new foreign listener reuses the old owned port', await until(() => listening(direct.port)));
  writeJsonAtomic(ownerFile(direct.ws), original);
  r = await stop(direct.ws, direct.port);
  check('stale launcher receipt cannot stop a reused port', r.status === 2 && alive(reusedPort) && await listening(direct.port), r.output);
  await cleanup(reusedPort);

  if (process.platform !== 'win32') {
    const slow = await owned('direct-slow', 'slow-term');
    r = await stop(slow.ws, slow.port);
    check('TERM-resistant owned listener is escalated by creation identity', r.status === 0 && !await listening(slow.port) && await until(() => !alive(slow.child)), r.output);
  }

  const cooperative = await owned('supervised', 'cooperative');
  const roles = Object.values(readJson(path.join(cooperative.ws, '.dodd/run/status.json')).roles).map((role) => role.pid).filter(Boolean);
  r = await stop(cooperative.ws, cooperative.port, [], { ps1: true });
  check('normal supervisor stop succeeds', r.status === 0 && await until(() => !alive(cooperative.child)), r.output);
  check('cooperative receipt released', !fs.existsSync(ownerFile(cooperative.ws)));
  const coopSnap = processSnapshot();
  check('cooperative web and scheduler exited', roles.every((pid) => !coopSnap.has(pid)));

  const fallback = await owned('supervised', 'fallback');
  const fallbackRoles = Object.values(readJson(path.join(fallback.ws, '.dodd/run/status.json')).roles).map((role) => role.pid).filter(Boolean);
  fs.rmSync(path.join(fallback.ws, '.dodd/run/control-token'));
  r = await stop(fallback.ws, fallback.port);
  await sleep(1000); // beyond the supervisor restart delay
  check('unreachable control falls back without a web restart', r.status === 0 && !await listening(fallback.port) && await until(() => !alive(fallback.child)), r.output);
  const finalSnap = processSnapshot();
  check('fallback web and scheduler exited', fallbackRoles.every((pid) => !finalSnap.has(pid)));
  r = await stop(fallback.ws, fallback.port);
  check('free port remains a no-op with stale/missing receipt', r.status === 0, r.output);
  if (process.platform === 'linux') {
    // A port that answers although this system lists no listener for it (redirected, or on the host of a container).
    const hidden = path.join(tmp, 'no-listeners.mjs');
    fs.writeFileSync(hidden, "import fs from 'node:fs'; const read = fs.readFileSync; fs.readFileSync = (file, ...rest) => /^\\/proc\\/net\\/tcp/.test(file) ? 'sl local_address\\n' : read(file, ...rest);\n");
    r = await stop(workspace('hidden'), sentinelPort, [], { node: ['--import', hidden] });
    check('a port that answers without a listener in sight is not called free', r.status === 2 && /answers, but its listener can't be seen/.test(r.output) && alive(sentinel), r.output);
  }
  check('unrelated process and caller survive every stop', alive(sentinel) && await listening(sentinelPort) && finalSnap.has(process.pid));

  if (process.platform === 'win32') {
    // A stop that frees a serving port also runs the dashboard extensions' stopEntry (the health
    // widget's stop.ps1) for this workspace, unless the workspace's dashboard listens on another
    // port. The fixture script only records that it ran; no widget is started.
    const fx = installContractPack('dodd-stop-ext-');
    try {
      fs.writeFileSync(path.join(fx.ws, 'dodd.config.yaml'), `moduleRoots:\n  - ${fx.moduleRoot.replace(/\\/g, '/')}\n`);
      const manifest = path.join(fx.moduleDir, 'dodd.module.yaml');
      fs.writeFileSync(manifest, fs.readFileSync(manifest, 'utf8').replace('dashboardStartup: { version: 1, entry: dist/startup.cjs }', 'dashboardStartup: { version: 1, entry: dist/startup.cjs, stopEntry: dist/stop.ps1 }'));
      const receipt = path.join(fx.moduleDir, 'dist', 'stopped.txt');
      fs.writeFileSync(path.join(fx.moduleDir, 'dist', 'stop.ps1'), "param([string]$Workspace)\n[IO.File]::WriteAllText((Join-Path $PSScriptRoot 'stopped.txt'), $Workspace)\n");
      const ran = () => fs.existsSync(receipt);
      // A port nothing listens on is a strict no-op: a live dashboard the receipt does not
      // describe (another launcher, next dev, an older core) keeps its widget.
      r = await stop(fx.ws, await freePort());
      check('a free port never runs stopEntry', r.status === 0 && !ran() && !/xtension/.test(r.output), r.output);
      // The workspace's owned dashboard on port A; stopping it runs stopEntry with this workspace.
      const portA = await freePort();
      const a = launch([FIXTURE, 'direct', fx.ws, String(portA)]);
      check('extension fixture A listens', await until(() => listening(portA)), a.output);
      // A second, supervised dashboard of the same workspace on port B (no receipt: A holds it).
      const portB = await freePort();
      const b = launch([FIXTURE, 'supervised', fx.ws, String(portB)]);
      check('extension fixture B listens', await until(() => listening(portB)), b.output);
      r = await stop(fx.ws, portB);
      check('stopping B while A still serves the workspace keeps its extensions', r.status === 0 && !await listening(portB) && !ran() && r.output.includes(`listens on port ${portA}`), r.output);
      r = await stop(fx.ws, portA);
      check('stopping the serving dashboard runs stopEntry with this workspace', r.status === 0 && !await listening(portA) && ran() && path.resolve(fs.readFileSync(receipt, 'utf8')) === path.resolve(fx.ws) && /Stopped dashboard extension fx-notes/.test(r.output), r.output);
      await cleanup(a); await cleanup(b);
    } finally { fx.cleanup(); }
  }
  // A workspace with recorded pack services but no config file still has them stopped: the stop
  // keys on .dodd/services, not on dodd.config.yaml.
  {
    const ws = workspace('services-without-config'), port = await freePort();
    const service = launch(['-e', 'setInterval(() => {}, 1000)']);
    check('pack service fixture runs', await until(() => processIdentity(service.pid)?.creationTime), service.output);
    const state = path.join(ws, '.dodd', 'services', 'fx-service.json');
    fs.mkdirSync(path.dirname(state), { recursive: true });
    writeJsonAtomic(state, { id: 'fx-service', pid: service.pid, creationTime: processIdentity(service.pid).creationTime });
    const res = await stop(ws, port);
    check('a stop without dodd.config.yaml still stops recorded pack services',
      !fs.existsSync(path.join(ws, 'dodd.config.yaml')) && res.status === 0 && await until(() => !alive(service)) && !fs.existsSync(state), res.output);
    await cleanup(service);
  }
  // A stop on a port nothing listens on, while this workspace's dashboard runs on another port: its pack services
  // stay (they belong to that dashboard), as its extensions do.
  {
    const ws = workspace('services-other-port'), portA = await freePort();
    const a = launch([FIXTURE, 'direct', ws, String(portA)]);
    check('pack-service owner fixture A listens', await until(() => listening(portA)), a.output);
    const service = launch(['-e', 'setInterval(() => {}, 1000)']);
    check('pack service fixture runs beside A', await until(() => processIdentity(service.pid)?.creationTime), service.output);
    const state = path.join(ws, '.dodd', 'services', 'fx-service.json');
    fs.mkdirSync(path.dirname(state), { recursive: true });
    writeJsonAtomic(state, { id: 'fx-service', pid: service.pid, creationTime: processIdentity(service.pid).creationTime });
    const res = await stop(ws, await freePort());
    check('a stop of another port leaves the pack services of the workspace\'s live dashboard',
      res.status === 0 && alive(service) && fs.existsSync(state) && res.output.includes(`Pack services left running: this workspace's dashboard listens on port ${portA}`) && await listening(portA), res.output);
    const done = await stop(ws, portA);
    check('stopping that dashboard then stops them', done.status === 0 && await until(() => !alive(service)) && !fs.existsSync(state), done.output);
    await cleanup(a); await cleanup(service);
  }
  // The web server that stays when Dodd's main process is killed. First what must never happen: a program that isn't
  // surely this Dodd's is never ended, whatever its number, name, port or start. Real programs, the real stop.
  {
    const ws = workspace('left-web'), other = workspace('left-web-other'), port = await freePort(), away = await freePort(), third = await freePort();
    const gone = spawnSync(process.execPath, ['-e', ''], { windowsHide: true }).pid;
    const file = path.join(ws, '.dodd/run/role-web.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const stranger = launch([FIXTURE, 'listener', ws, String(port), 'next-server start-dashboard']);
    const beside = launch([FIXTURE, 'listener', ws, String(away), 'next-server']);
    // In the process group of this test, so it leads none.
    const member = spawn(process.execPath, [FIXTURE, 'listener', ws, String(third), 'next-server'], { stdio: 'ignore', windowsHide: true });
    children.add(member);
    check('strangers listen', await until(async () => await listening(port) && await listening(away) && await listening(third)));
    const birth = (pid) => processSnapshot().get(pid)?.birth;
    const right = { role: 'web', kind: 'web', pid: stranger.pid, birth: birth(stranger.pid), at: place(), workspace: ws, port, supervisorPid: gone, startedAt: new Date().toISOString(), verifiable: false };
    const never = [
      ['no record at all', null],
      ['a record that an older Dodd wrote, without a start', { ...right, birth: undefined }],
      ['the number of a web server that ended, now a stranger\'s', { ...right, birth: `${right.birth}1` }],
      ['a web server that ended', { ...right, pid: gone }],
      ['a record from another computer or container', { ...right, at: place().replace(os.hostname(), 'another-host') }],
      ['a record that doesn\'t say where it was written', { ...right, at: undefined }],
      ['a record that came with a copied folder', { ...right, workspace: other }],
      ['a record for another port', { ...right, port: away }],
      ['a record of another service', { ...right, role: 'mcp', kind: 'mcp' }],
      ['a web server that doesn\'t hold the port: a stranger does', { ...right, pid: beside.pid, birth: birth(beside.pid) }],
      ['a program on the port that leads no group of its own', { ...right, pid: member.pid, birth: birth(member.pid), port: third }, third],
      ['a web server whose launcher still runs', { ...right, supervisorPid: process.pid }],
      ['a damaged record', { pid: stranger.pid }],
    ];
    for (const [name, rec, asked = port] of never) {
      if (rec) writeJsonAtomic(file, rec); else fs.rmSync(file, { force: true });
      const res = await stop(ws, asked);
      check(`never ended: ${name}`, res.status === 2 && await listening(port) && await listening(away) && await listening(third) && [stranger, beside, member].every(alive), res.output);
    }
    for (const child of [stranger, beside, member]) if (child !== member) await cleanup(child); else child.kill();
    // The proof on made-up processes: a second owner of the port, and a stop that is asked from inside.
    const P = 200, web = { ...row(P, 1, 'web', 5), pgid: P }, server = { ...row(201, P, 'server', 6), pgid: P }, own = { ...row(202, P, 'agent', 7), pgid: 202 };
    const input = { record: { ...right, pid: P, birth: 'web', supervisorPid: 150 }, workspace: ws, port, listeners: [201], rows: new Map([[P, web], [201, server], [202, own]]), callerPid: 999 };
    const prove = (changed = {}) => ownership.proveLeftWeb({ ...input, ...changed });
    check('left web server: proven with what is in its group, and nothing that has a group of its own', prove()?.root === P && prove().targets.map((t) => t.pid).join() === '200,201', JSON.stringify(prove()));
    const { record } = input;
    for (const [name, changed] of [['a record of another workspace', { record: { ...record, workspace: other } }], ['a record of another port', { record: { ...record, port: away } }], ['one that left its group', { rows: new Map([[P, { ...web, pgid: 100 }], [201, server]]) }],
      ['another program on the same port', { listeners: [201, 300] }], ['nobody on the port', { listeners: [] }], ['asked from inside its group', { callerPid: 201 }], ['asked by a program it started', { callerPid: 202 }],
      ['a launcher that runs on', { rows: new Map([[150, row(150, 1, 'launcher', 4)], [P, { ...web, ppid: 150 }], [201, server]]) }]])
      check(`left web server: ${name} refuses`, prove(changed) === null);
  }
  // The real thing: the launcher is killed. The web server ends by itself; one that doesn't is what `dodd stop` ends.
  for (const [mode, extra, name] of [['production', [], 'a web server'], ['production', ['ignore-term'], 'a web server that is deaf to SIGTERM'], ['left', [], 'a web server that stays']]) {
    if (mode === 'left' && process.platform === 'win32') continue; // no proof there: it is refused, as before
    const ws = workspace(`killed-${mode}-${extra.length}`), port = await freePort();
    const launcher = launch([FIXTURE, mode, ws, String(port), ...extra]);
    const role = () => readJson(path.join(ws, '.dodd/run/role-web.json'));
    check(`${name} runs`, await until(async () => /programs \d+/.test(launcher.output) && role() && await listening(port)), launcher.output);
    const [, first, second, mark, args] = /programs (\d+) (\d+) mark (\S+) args (\d+)/.exec(launcher.output), inGroup = Number(first), ownGroup = Number(second);
    check(`${name}: what it starts gets neither the mark nor the argument`, mode === 'left' || (mark === 'none' && args === '0'), launcher.output);
    const web = role().pid, rowsNow = processSnapshot(), lives = (pid) => sameProcess(rowsNow.get(pid), processSnapshot().get(pid));
    try {
      const running = await stop(workspace(`asks-${mode}-${extra.length}`), port);
      check(`${name}: a stop for another workspace leaves it alone while it runs`, running.status === 2 && lives(web), running.output);
      const from = Date.now();
      process.kill(launcher.pid, 'SIGKILL');
      if (mode === 'left') {
        await until(() => !alive(launcher));
        check(`${name}: still there a second later`, !await until(async () => !await listening(port), 1000));
        const wrong = await stop(workspace('left-asks-after'), port);
        check(`${name}: a stop for another workspace leaves it alone when its launcher is gone, too`, wrong.status === 2 && lives(web) && await listening(port), wrong.output);
        const shown = await collectStatus({ ws, port, strategy: 'dev', env: {} }), said = [];
        check(`${name}: dodd status says that no Dodd runs, and what to do`, !shown.running && shown.state === 'stopped' && shown.note?.includes(`web server (pid ${web}) still holds the port`) && shown.note.includes(`dodd stop --port ${port}`), JSON.stringify(shown));
        check(`${name}: a start refuses and names the command`, await alreadyRunning(ws, port, { graceMs: 0, say: (l) => said.push(l), warn: (l) => said.push(l) }) === 2 && said.length === 1 && said[0].includes(`pid ${web}`) && said[0].includes(`dodd stop --port ${port}`), said.join('\n'));
        const res = await stop(ws, port);
        check(`${name}: dodd stop ends it and frees the port`, res.status === 0 && /main process of this Dodd was killed/.test(res.output) && !await listening(port), res.output);
        check(`${name}: then a start goes on`, (await dashboardState(ws, port)).state === 'free' && await alreadyRunning(ws, port, { graceMs: 0 }) === null);
      } else check(`${name} ends with its killed launcher and frees the port`, await until(async () => !lives(web) && !await listening(port), 15_000), `${Date.now() - from} ms`);
      if (process.platform !== 'win32') {
        if (extra.length) check(`${name}: what is in its group ends too, also deaf to SIGTERM`, await until(() => !lives(inGroup)));
        check(`${name}: a program with a group of its own runs on, as after a normal stop`, lives(ownGroup));
      }
    } finally {
      for (const pid of [web, inGroup, ownGroup]) if (rowsNow.has(pid) && lives(pid)) process.kill(pid, 'SIGKILL');
    }
  }
  check('strangers outlive all of that', alive(sentinel) && await listening(sentinelPort));
  // Localized Windows netstat states can span two words (e.g. "EN ATTENTE", "A ESCUTAR"); empty tables signal fallback.
  {
    const sample = [
      '  TCP    0.0.0.0:38472          0.0.0.0:0              EN ATTENTE      4242',
      '  TCP    [::]:38472             [::]:0                 A ESCUTAR       9001',
      '  TCP    127.0.0.1:38472        127.0.0.1:54321        ESTABLISHED     7777',
      '  TCP    0.0.0.0:8080           0.0.0.0:0              LISTENING       1111',
    ].join('\r\n');
    const parsed = parseNetstatListeners(sample, 38472);
    check('parseNetstatListeners handles two-word localized TCP listening states',
      parsed.anyListening === true && JSON.stringify(parsed.pids.sort((a, b) => a - b)) === '[4242,9001]', JSON.stringify(parsed));
    const empty = parseNetstatListeners('  TCP    127.0.0.1:38472        127.0.0.1:54321        ESTABLISHED     7777\r\n', 38472);
    check('parseNetstatListeners flags tables with no listening TCP rows for PowerShell fallback',
      empty.anyListening === false && empty.pids.length === 0, JSON.stringify(empty));
  }
  console.log(`stop-running selftest: ${passed}/${passed} passed (${process.platform}/${process.arch})`);
} finally {
  for (const child of children) await cleanup(child);
  fs.rmSync(tmp, { recursive: true, force: true });
}
