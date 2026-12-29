#!/usr/bin/env node
// Real launcher/coordinator entry points in disposable copies. Preparation is
// stubbed, and the stock port literal is mapped to an ephemeral fixture port.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { alreadyRunning, backgroundFile, newRecord } from './lib/background.mjs';
import { liveDashboardClaim, listenerPids, ownerFile, processSnapshot, registerDashboardOwner, sameProcess, unseenOwnerHint } from './lib/dashboard-ownership.mjs';
import { freePort } from './lib/free-port.mjs';
import { readJson, writeJsonAtomic } from '../../packages/core-lib/src/scheduler-lease.mjs';

const CORE = fileURLToPath(new URL('../../', import.meta.url));
const source = (file) => fs.readFileSync(path.join(CORE, file), 'utf8');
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
const alivePid = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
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
  for (const file of ['ops/scripts/lib/dashboard-ownership.mjs', 'packages/core-lib/src/scheduler-lease.mjs', 'packages/core-lib/src/locks.mjs', 'packages/core-lib/src/lock-owner.mjs', 'packages/core-lib/src/mask-secrets.mjs', 'packages/core-lib/src/token-shapes.mjs', 'packages/core-lib/src/mcp-bridge-env.mjs', 'packages/core-lib/src/child-process.mjs', 'packages/core-lib/src/program-paths.mjs', 'packages/core-lib/src/child-needs.mjs', 'packages/core-lib/src/module-roots.mjs', 'packages/core-lib/src/models.mjs', 'packages/core-lib/src/fs-atomic.mjs', 'packages/core-lib/src/write-whole.mjs']) write(path.join(root, file), source(file));
  for (const name of ['launch-port', 'next-project', 'supervisor-roles/web-end']) write(path.join(root, `ops/scripts/lib/${name}.mjs`), source(`ops/scripts/lib/${name}.mjs`));
  for (const file of ['packages/core-lib/src/core-dist.mjs', 'ops/scripts/lib/doctor-artifact.mjs', 'ops/scripts/lib/release-artifact.mjs', 'ops/scripts/lib/native-repair.mjs']) write(path.join(root, file), source(file));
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
  write(path.join(core, 'ops/scripts/start-dashboard.mjs'), entry);
  write(path.join(core, 'ops/scripts/ensure-native.mjs'), 'console.log("fixture native preparation");');
  const listener = path.join(root, 'listener.mjs');
  // It prints a made-up key in two pieces, as a stream may cut one.
  write(listener, `import fs from 'node:fs'; import net from 'node:net';
    const key = ['gh', 'p_', 'aB3dE6gH9kLm4TqW'.repeat(3).slice(0, 36)].join('');
    process.stderr.write('fixture says ' + key.slice(0, 20)); setTimeout(() => process.stderr.write(key.slice(20) + ' at /srv/x.mjs\\n'), 200);
    if (process.env.DODD_FIXTURE_TALK) { process.stdout.on('error', () => {}); setInterval(() => process.stdout.write('one more line\\n'), 50); }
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
  return launch([fx.entry, '--port', String(fx.port)], { DODD_HOME: fx.ws, DODD_SUPERVISOR: mode === 'direct' ? '0' : '1', DODD_FIXTURE_METADATA: metadata, DODD_FIXTURE_GATE: gate });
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
  {
    const fx = await fixture('competition');
    const gateA = path.join(fx.root, 'gate-a'), gateB = path.join(fx.root, 'gate-b');
    const first = start(fx, 'direct', 'available', gateA);
    check('first entry registers before listener startup', await until(() => !!readJson(ownerFile(fx.ws))), first.output);
    const receipt = readJson(ownerFile(fx.ws)); capture(first);
    const second = start(fx, 'direct', 'available', gateB);
    const madeUp = ['gh', 'p_', 'aB3dE6gH9kLm4TqW'.repeat(3).slice(0, 36)].join('');
    check('a direct start hides a key that the dashboard prints, and keeps the line', await until(() => /fixture says .*x\.mjs/.test(first.output)) && first.output.includes('fixture says <redacted> at /srv/x.mjs') && !first.output.includes(madeUp.slice(20)), first.output.replaceAll(madeUp, '<the key>'));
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
    {
      // A claim whose number answers. Each listing is made up; the last one stands for all later ones.
      const other = launch(['-e', 'setInterval(() => {}, 1000)']), pid = other.pid, holder = { pid, birth: 'b1', born: 1 };
      check('a program stands for the owner', await until(() => processSnapshot().has(pid)));
      const none = () => new Map([[process.pid, selfRow]]), has = (row) => () => none().set(pid, { pid, ...row });
      const fails = () => { throw new Error('no listing'); };
      const same = has({ birth: 'b1', born: 1 }), later = has({ birth: 'b2', born: 2 }), unread = has({ birth: null, born: null });
      const asked = (...each) => { let n = 0; return { snapshot: () => each[Math.min(n++, each.length - 1)]() }; };
      const claimOf = (owner, port = fx.port) => writeJsonAtomic(ownerFile(fx.ws), { ...receipt, port, owner });
      for (const [name, ...each] of [['is listed', same], ['only the second listing has', none, same], ['is in no listing', none], ['has no birth in any listing', unread],
        ['cannot be listed', fails], ['cannot be listed again', none, fails], ['has a birth only in the second listing', unread, same]]) {
        claimOf(holder);
        check(`a living owner that ${name} keeps its claim`, liveDashboardClaim(fx.ws, asked(...each))?.owner.pid === pid);
        const release = registerDashboardOwner(fx.ws, fx.port, asked(none, ...each)); release();
        check(`...and no new start takes it over (${name})`, !release.claimed && readJson(ownerFile(fx.ws))?.owner.pid === pid);
      }
      for (const [name, first] of [['does not have', none], ['has without a birth', unread]]) {
        claimOf(holder);
        check(`a dead owner's number that went to a new program, which the first listing ${name}: no claim`, liveDashboardClaim(fx.ws, asked(first, later)) === null);
        const release = registerDashboardOwner(fx.ws, fx.port, asked(none, first, later));
        check(`...and a new start takes it over (${name})`, release.claimed === true, release.reason); release();
      }
      const SAFE = 'when no dashboard of this workspace runs any more, on this computer or in another container or computer that shares the folder.';
      const names = (text, ws = fx.ws) => text.includes(`\nDodd can't tell if that dashboard still runs. It is safe to delete ${ownerFile(ws)} ${SAFE}`), silent = (text) => !/dashboard-owner|delete/.test(text);
      claimOf(holder);
      check('words: a launcher that is seen gets none', unseenOwnerHint(fx.ws, asked(same)) === '');
      for (const [name, listing] of [['is in no listing', none], ['has no birth', unread], ['cannot be listed', fails]]) check(`words: a launcher that ${name}: the file, and when it is safe to delete it`, names(unseenOwnerHint(fx.ws, asked(listing))));
      check('words: a dead launcher gets none, there is no refusal', unseenOwnerHint(fx.ws, asked(later)) === '');
      {
        // The real messages of dodd start and dodd stop. Seen: the program above. Not seen (Linux): a thread's number, as after a container was started again.
        const thread = process.platform === 'linux' && fs.readdirSync('/proc/self/task').map(Number).find((t) => t !== process.pid);
        const seen = processSnapshot().get(pid), elsewhere = await freePort();
        const said = async (ws, port) => { let text = ''; const tell = (line) => { text += `${line}\n`; }; const code = await alreadyRunning(ws, port, { graceMs: 0, say: tell, warn: tell }); return { code, text }; };
        const doddStop = async (ws) => { const child = launch([path.join(CORE, 'ops/scripts/dodd.mjs'), 'stop', '--port', String(fx.port), '--ws', ws, '--core', CORE]); await until(() => child.closed, 60000); return { code: child.exitCode, text: child.output }; };
        await Promise.all([['seen', seen, silent], ...(thread ? [['not seen', { ...seen, pid: thread }, names]] : [])].flatMap(([who, owner, right]) => [['the same port', fx.port, /already starting/, /still starting its dashboard/, 2], ['another port', elsewhere, /another port/, /runs on port/, 0]].map(async ([where, port, starts, stops, stopCode]) => {
          const ws = path.join(fx.root, `words ${who} ${where}`);
          write(path.join(ws, 'dodd.config.yaml'), 'instance:\n  name: fixture\n  kind: personal\n');
          fs.mkdirSync(path.join(ws, 'content'));
          writeJsonAtomic(ownerFile(ws), { ...receipt, workspace: ws, port, owner });
          const a = await said(ws, fx.port), b = await doddStop(ws);
          check(`words: dodd start, launcher ${who}, ${where}`, a.code === 2 && starts.test(a.text) && right(a.text, ws), a.text);
          check(`words: dodd stop, launcher ${who}, ${where}`, b.code === stopCode && stops.test(b.text) && right(b.text, ws), b.text);
          check(`words: the claim is still there (${who}, ${where})`, readJson(ownerFile(ws))?.owner.pid === owner.pid);
          if (who !== 'not seen') return;
          write(backgroundFile(ws), JSON.stringify(newRecord({ ws, port, strategy: 'standard', runner: selfRow, nonce: 'n' })));
          const c = await said(ws, fx.port);
          check(`words: dodd start beside a background start that is seen names no file (${where})`, c.code === 2 && silent(c.text), c.text);
        })));
      }
      if (process.platform === 'linux') {
        const read = fs.readFileSync, owner = processSnapshot().get(pid), stat = read(`/proc/${pid}/stat`, 'utf8');
        const upToBirth = stat.slice(0, stat.indexOf(` ${owner.born} `) + String(owner.born).length); // its last digit is missing
        for (const [how, text] of [['is empty', ''], ['ends before the birth', stat.slice(0, stat.lastIndexOf(')') + 6)], ['ends within the birth', upToBirth]]) {
          claimOf(owner);
          let kept, release;
          fs.readFileSync = (f, ...rest) => (f === `/proc/${pid}/stat` ? text : read(f, ...rest));
          try { kept = liveDashboardClaim(fx.ws); release = registerDashboardOwner(fx.ws, fx.port); } finally { fs.readFileSync = read; }
          release();
          check(`a living owner whose process record ${how} keeps its claim`, kept?.owner.pid === pid && !release.claimed);
        }
        // The computer was cut off and started again; this program's own thread stands for the one that has the number now.
        const thread = fs.readdirSync('/proc/self/task').map(Number).find((t) => t !== process.pid);
        const [boot, ticks] = selfRow.birth.split(':');
        const before = { pid: thread, birth: `00000000-0000-4000-8000-000000000000:${ticks}`, born: selfRow.born };
        const start0 = (port) => alreadyRunning(fx.ws, port, { graceMs: 0, say: () => {}, warn: () => {} });
        const elsewhere = await freePort();
        claimOf(before);
        check('the owner is from before the last start and a thread has its number: no claim', liveDashboardClaim(fx.ws) === null);
        check('...and dodd start goes on', await start0(fx.port) === null);
        claimOf(before, elsewhere);
        check('...also when it ran on another port', await start0(fx.port) === null);
        const again = start(fx); await ready(fx, again);
        check('...and the launcher itself takes the claim over', readJson(ownerFile(fx.ws))?.owner.pid === again.pid, again.output);
        r = await stop(fx.ws, fx.port); check('...and can be stopped', r.status === 0, r.output);
        claimOf({ ...before, birth: `${boot}:${ticks}` });
        check('a thread has the number, but the owner is from this start and can live in a container: the claim stays', liveDashboardClaim(fx.ws)?.owner.pid === thread);
        check('...and dodd start refuses', await start0(fx.port) === 2);
        // A killed owner that its parent never asks for (as in a container whose first program doesn't): the shell became a sleep.
        const parent = spawn('sh', ['-c', 'sleep 1 & echo $!; exec sleep 60'], { stdio: ['ignore', 'pipe', 'ignore'] }); children.push(parent);
        parent.output = ''; parent.stdout.on('data', (data) => { parent.output += data; });
        await until(() => /\d+/.test(parent.output));
        const ended = Number(parent.output), living = processSnapshot().get(ended);
        claimOf(living);
        check('a living owner keeps its claim', liveDashboardClaim(fx.ws)?.owner.pid === ended);
        check('an owner that ended and that nobody asked for: it still answers, but has no claim', await until(() => !processSnapshot().get(ended)) && alivePid(ended) && liveDashboardClaim(fx.ws) === null);
        check('...and dodd start goes on', await start0(fx.port) === null);
        parent.kill('SIGKILL');
      }
      await cleanup(other);
      claimOf(holder);
      check('the owner has ended after the listing: no claim', liveDashboardClaim(fx.ws, asked(same)) === null);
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

  {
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

  {
    const fx = await fixture('nobody-reads');
    const child = launch([fx.entry, '--port', String(fx.port)], { DODD_HOME: fx.ws, DODD_SUPERVISOR: '0', DODD_FIXTURE_TALK: '1' });
    await ready(fx, child);
    child.stdout.destroy(); child.stderr.destroy();
    await sleep(1500);
    check('a direct start goes on when nobody reads its output any more', alive(child) && await listening(fx.port), `exit ${child.exitCode ?? child.signalCode}`);
    const r = await stop(fx.ws, fx.port);
    check('...and can still be stopped', r.status === 0 && await until(() => !alive(child)), r.output);
  }

  {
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

  {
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
