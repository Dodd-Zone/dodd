#!/usr/bin/env node
// `dodd start --background`, `dodd logs`, `dodd status` and what `dodd stop` and a second `dodd start` do with it.
//   node ops/scripts/background-start.selftest.mjs [--only unit|adapter|crash|stock]
//
// The real entry point on disposable workspaces and free ports outside 38472-38476, with no browser and no
// scheduler. The adapter fixture behaves like a remote-access pack: it stays in the foreground, prints to the
// terminal, runs the dashboard and a helper as children and ends when its dashboard ends.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import http from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { RESTART_WAITS_MS, afterExit, alreadyRunning, askBackgroundStop, backgroundFile, backgroundRecord, endTree, endedNote, claimUnread, liveBackground, lookDue, newRecord, renewTree, roleSignature, runnerGone, startBackground, stopBackground, stopConfirmed, stopFile, takeStartFlags } from './lib/background.mjs';
import { adapterStatus } from './adapter-action.mjs';
import { chainTo, processSnapshot, sameProcess } from './lib/dashboard-ownership.mjs';
import { SHAPES, lineMasker, maskLine, secretValues } from './lib/log-mask.mjs';
import { components, parseLogsArgs } from './lib/logs-command.mjs';
import { createScratch } from './lib/scratch.mjs';
import { adapterComponents, startedAtMs, uptime } from './lib/status-command.mjs';
import { StartLog, logDirOf, printLog, startLogs, tailLines } from './lib/start-log.mjs';
import { scaling } from '../../packages/core-lib/src/scaling-cost.mjs';
import { readJson } from '../../packages/core-lib/src/scheduler-lease.mjs';

const CORE = fileURLToPath(new URL('../../', import.meta.url));
const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1] : null;
const tmp = fs.realpathSync.native(createScratch('background-start').dir);
const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
let passed = 0;
const check = (name, ok, detail = '') => { assert.ok(ok, `${name}: ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`); passed++; console.log(`ok ${name}`); };
/** The dashboard runs with another pid: false while its file is not there, as in the moment between two of them. */
const replaced = (now, before) => Number.isInteger(now?.pid) && now.pid !== before;
const until = async (fn, ms = 20_000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v || Date.now() > end) return v; await sleep(100); } };
const listening = (port) => new Promise((resolve) => { const s = net.connect(port, '127.0.0.1'); s.once('connect', () => { s.destroy(); resolve(true); }); s.once('error', () => resolve(false)); });
const picked = new Set();
async function freePort() { // below the usual dynamic ranges, so no other listen(0) takes it meanwhile
  for (;;) {
    const port = 20_000 + Math.floor(Math.random() * 10_000);
    if (!picked.has(port) && await new Promise((r) => { const s = net.createServer(); s.once('error', () => r(false)); s.listen(port, '127.0.0.1', () => s.close(() => r(true))); })) { picked.add(port); return port; }
  }
}
// Built at run time, so the leak scan has nothing to find in this file.
const tunnelToken = Buffer.from(JSON.stringify({ a: 'fixture-account', t: 'fixture-tunnel', s: 'fixture-value' })).toString('base64');
const envValue = ['fixture', 'env', 'value', '0123456789'].join('-');

// What the log must never hold: [shape, text], and where in the output it can stand. {v} is the secret; a
// shape with a value of its own is one of the shared maskers'. Kept as two tables, so they can move with the patterns.
const V = ['Zq9v', 'Xk27', 'Lm4T'].join('');
const letters = (n) => 'aB3dE6gH9k'.repeat(Math.ceil(n / 10)).slice(0, n);
const base64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const SECRET_SHAPES = [
  ['NAME_KEY=', 'DB_API_KEY={v}'],
  ['NAME_KEY_OLD=', 'DB_API_KEY_OLD={v}'],
  ['a value with a comma', 'DB_PASSWORD=abc,{v}'],
  ['a value with a semicolon', 'DB_PASSWORD=abc;{v}'],
  ['a value with a blank', 'password: abc {v}'],
  ['a quoted value', `SOME_SECRET='abc {v}'`],
  ['an escaped quote in a value', '{"password": "abc\\"{v}", "user": "me"}'],
  ['a quote that never closes', 'password="abc {v}'],
  ['JSON', '{"clientSecret":"{v}"}'],
  ['JSON inside JSON', '{"body":"{\\"password\\":\\"{v}\\"}"}'],
  ['JSON inside JSON inside JSON', '{\\\\\\"token\\\\\\":\\\\\\"{v}\\\\\\"}'],
  ['an inspected object', `{ auth: { user: 'me', pass: '{v}' } }`],
  ['cookie:', 'cookie: a=1; session={v}'],
  ['set-cookie:', 'set-cookie: dodd_session={v}; Path=/; HttpOnly'],
  ['quoted cookies', `'set-cookie': [ 'a=1', 'b={v}' ]`],
  ['?key=', 'GET /x?key={v}&page=2 200'],
  ['&access_token=', 'GET /x?page=2&access_token={v} 200'],
  ['--token value', 'cloudflared tunnel run --token {v} --url x'],
  ['--api-key=value', 'run --api-key={v} now'],
  ['a header', 'CF-Access-Client-Secret: {v}'],
  ['authorization: Basic', 'authorization: Basic {v}{v}='],
  ['Bearer', 'sent Bearer {v}{v}'],
  ['token value', 'using token {v} for this'],
  ['user:password@host', 'postgres://me:{v}@host/db'],
  ['an @ in a password', 'postgres://me:ab@{v}@host/db'],
  ['cloudflared connector token', '{v}', tunnelToken],
  ['JWT', '{v}', [base64({ alg: 'none', typ: 'JWT' }), base64({ sub: 'fixture' }), letters(40)].join('.')],
  ['GitHub token', '{v}', `gh${'p'}_${letters(36)}`],
  ['npm token', '{v}', `np${'m'}_${letters(36)}`],
  ['Google key', '{v}', `AI${'za'}${letters(35)}`],
  ['Slack token', '{v}', `xo${'xb'}-${letters(24)}`],
];
const POSITIONS = [
  ['alone', (t) => [t]],
  ['after other text', (t) => [`request 12 failed: ${t}`]],
  ['before other text', (t) => [`${t} (attempt 2)`]],
  ["behind a role's prefix", (t) => [`[web] [out] ${t}`]],
  ['in a very long line', (t) => [`${'word '.repeat(1500)}${t} ${'word '.repeat(4000)}`]],
];

async function unit() {
  // ---- rotation: size, day, how many files are kept, and what is never deleted
  const dir = path.join(tmp, 'unit logs');
  const others = ['web.log', 'dodd-start-20261219-211615.log', 'dodd-2026-01-01.log.txt', 'dodd-2026-1-1.log'];
  for (const name of others) write(path.join(dir, name), 'not ours\n');
  let day = new Date(2026, 0, 5, 12);
  const log = new StartLog(dir, { capBytes: 200, keep: 3, now: () => day });
  for (let i = 0; i < 20; i++) log.write(`line ${i} ${'x'.repeat(40)}`);
  const files = startLogs(dir);
  check('the size cap opens numbered files and keeps a fixed number', files.length === 3 && files.every((f) => fs.statSync(f.file).size <= 200) && files.at(-1).n > 3, files);
  check('the tail reads back over files, oldest first', tailLines(files.map((f) => f.file), 5).map((l) => Number(/line (\d+)/.exec(l)[1])).join() === '15,16,17,18,19');
  day = new Date(2026, 0, 6, 0, 1);
  log.write('next day');
  const newest = () => startLogs(dir).at(-1).file;
  check('a new day opens its own file', path.basename(newest()) === 'dodd-2026-01-06.log');
  day = new Date(2026, 0, 4);
  log.write('clock set back');
  check('a clock set back stays in the newest file', /next day\n.*clock set back\n$/.test(fs.readFileSync(newest(), 'utf8')));
  check('files with another name are never deleted', others.every((n) => fs.existsSync(path.join(dir, n))));
  new StartLog(dir, { capBytes: 200, keep: 3, now: () => new Date(2026, 0, 6, 1) }).write('second start');
  check('a second start the same day appends', startLogs(dir).at(-1).n === 1 && /second start/.test(fs.readFileSync(newest(), 'utf8')));

  // ---- follow, for both rotation schemes
  for (const scheme of ['next name', 'rename to .1']) {
    const fdir = path.join(tmp, `follow ${scheme}`);
    const role = path.join(fdir, 'web.log');
    const writer = scheme === 'next name' ? new StartLog(fdir, { capBytes: 300, keep: 50 }) : null;
    const add = (line) => {
      if (writer) return writer.write(line);
      fs.mkdirSync(fdir, { recursive: true });
      if (fs.existsSync(role) && fs.statSync(role).size > 300) { fs.rmSync(`${role}.1`, { force: true }); fs.renameSync(role, `${role}.1`); }
      fs.appendFileSync(role, `${line}\n`);
    };
    for (let i = 0; i < 3; i++) add(`before ${i}`);
    let seen = '';
    const stop = new AbortController();
    const list = writer ? () => startLogs(fdir).map((f) => f.file) : () => [`${role}.1`, role].filter((f) => fs.existsSync(f));
    const following = printLog({ list, lines: 2, follow: true, pollMs: 20, signal: stop.signal, write: (x) => { seen += x; } });
    for (let i = 0; i < 40; i++) { add(`after ${i} ${'y'.repeat(40)}`); await sleep(40); }
    await until(() => seen.includes('after 39'));
    stop.abort();
    await following;
    const numbers = [...seen.matchAll(/after (\d+)/g)].map((m) => Number(m[1]));
    check(`follow shows every line once across rotations (${scheme})`, numbers.join() === [...Array(40).keys()].join() && !seen.includes('before 0') && seen.includes('before 2'), numbers.join());
  }

  // ---- masking
  const lines = [];
  const feed = lineMasker((l) => lines.push(l));
  const text = `connector ${tunnelToken} started\nFIXTURE_API_KEY=${envValue}\n`;
  for (let at = 0; at < text.length; at += 7) feed.push(Buffer.from(text.slice(at, at + 7)));
  feed.push(Buffer.from(`last SOME_SECRET='${envValue}'`));
  feed.end();
  check('a token and an environment line are masked across chunks', lines.length === 3 && !lines.join('\n').includes(envValue) && lines[0] === 'connector <redacted> started', lines);
  // Any piece of the value counts, not only the whole of it.
  const pieces = (value) => [...Array(Math.max(1, value.length - 7)).keys()].map((i) => value.slice(i, i + 8));
  for (const [shape, text, value = V] of SECRET_SHAPES) for (const [position, place] of POSITIONS) for (const size of [Infinity, 5]) {
    const input = Buffer.from(place(text.replaceAll('{v}', value)).join('\n') + '\nnext line\n');
    const seen = [], masker = lineMasker((l) => seen.push(l));
    for (let at = 0; at < input.length; at += size) masker.push(input.subarray(at, at + size));
    masker.end();
    const leaks = pieces(value).filter((p) => seen.join('\n').includes(p));
    assert.ok(!leaks.length && seen.at(-1) === 'next line', `masked: ${shape}, ${position}, chunks of ${size}: ${JSON.stringify(seen.map((l) => l.slice(-200)))}`);
  }
  check(`masked: ${SECRET_SHAPES.length} shapes in ${POSITIONS.length} positions, whole and in chunks of 5 bytes`, true);
  check('masked: a coloured value', !maskLine(`TOKEN=\u001b[32m${envValue}\u001b[0m`).includes(envValue));
  const next = [];
  const asks = lineMasker((l) => next.push(l));
  asks.push(Buffer.from(`password:\n  ${V}\n[web] [out] "clientSecret": "\n[mcp] [out] other role\n[web] [out] ${V}\napi_key: |\n\n  ${V}\nafter\n`));
  check('masked: a value on the next line of the same process', !next.join('\n').includes(V) && next.includes('[mcp] [out] other role') && next.at(-1) === 'after' && next[1] === '<redacted>', next);
  for (const [what, text, ...gone] of [
    ['an option', `run --token\n${V}`, V],
    ['a line that goes on', 'login --token \\\n  zorblat x', 'zorblat'],
    ['a list of one process among lines of another', '[web] tokens:\n[mcp] ready\n[web] - zorb1\n[mcp] ready\n[web] - zorb2', 'zorb1', 'zorb2'],
    ['a list with numbers and a comment', 'tokens: # home\n1. zorb1\n# work\n2. zorb2', 'zorb1', 'zorb2'],
    ['a name below a name that has no value yet', 'DB_PASSWORD :=\nAPI_TOKEN := zorblat', 'zorblat'],
    ['a long value on four lines', `API_TOKEN=${'t5Yb'.repeat(15)}\n${'q7Rm'.repeat(15)}\n${'k2Wd'.repeat(15)}\nmZ7wQ2x==`, 't5Yb', 'q7Rm', 'k2Wd', 'mZ7wQ2x'],
    ['a value cut by a line end', 'password: "violet\n  harbour lantern"', 'harbour', 'lantern'],
  ]) {
    const seen = [], masker = lineMasker((l) => seen.push(l));
    masker.push(Buffer.from(`${text}\nafter\n`));
    masker.end();
    check(`masked over several lines: ${what}`, !gone.some((v) => seen.join('\n').includes(v)) && seen.at(-1) === 'after' && seen.length === text.split('\n').length + 1, seen);
  }
  const settings = [], ofSettings = lineMasker((l) => settings.push(l));
  ofSettings.push(Buffer.from(`SESSION_SECRET=${'t5Yb'.repeat(16)}\nPORT=3000\nLOG_LEVEL=2\n`));
  check('the settings below a long value are kept', !settings.join().includes('t5Yb') && settings.slice(1).join() === 'PORT=3000,LOG_LEVEL=2', settings);
  for (const line of ['src/components/Button2.tsx', 'README2.md', '/var/log/app2', '2026-12-30', 'FEATURE_X=']) {
    const seen = [], below = lineMasker((l) => seen.push(l));
    below.push(Buffer.from(`API_TOKEN=${'t5Yb'.repeat(15)}\n${line}\nafter\n`));
    below.end();
    check(`a line below a long value is kept: ${line}`, !seen.join().includes('t5Yb') && seen.slice(1).join() === `${line},after`, seen);
  }
  const usual = ['token refresh done', 'server ready on port 38472', '- GET /tasks 200', '- job backup ok', '1. start', '2. stop v0.66.3'], same = [];
  const daily = lineMasker((l) => same.push(l));
  daily.push(Buffer.from(`${usual.join('\n')}\n`));
  check('ordinary lines below such a name are kept', same.join('\n') === usual.join('\n'), same);
  const kept = ['[web] [out]  GET /api/health?scope=web 200 in 16ms', '[web] [out] [dodd] MCP HTTP server not started: DODD_MCP_HTTP=0', '[dodd-mcp] HTTP serving <workspace> at http://127.0.0.1:27462/mcp',
    'SyntaxError: Unexpected token } in JSON at position 5', 'port 27460, strategy standard, runner pid 28404, node 26.15.0', 'GET /missions?status=active&page=2 200'];
  check('ordinary lines are kept', kept.every((l) => maskLine(l) === l), kept.map((l) => maskLine(l)));
  // Openers with no end, and runs of what the patterns repeat: the ways a pattern can look at the same text again and again.
  const runs = ['token', 'key=', '?key', '&a.b', '--token ', '-key', 'cookie', 'a://', '"password":"', `"password":\\"`, '\\', ' ', `key: '`, 'eyJ-', 'a1'];
  for (const [shape, re, to] of SHAPES) for (const run of runs) {
    const args = [(text) => text.replace(re, to), (n) => run.repeat(Math.ceil(n / run.length)), 1000];
    // Four rounds keep the many pairs quick. On a busy machine they can all be slow, so a result over the limit is measured with the usual number, and that one decides.
    let cost = scaling(...args, 4);
    if (!cost.linear) cost = scaling(...args);
    assert.ok(cost.linear, `the cost of '${shape}' grows with the text for a run of ${JSON.stringify(run)}: ${cost.text}`);
  }
  check('the cost of each pattern grows with the line and not faster', true);
  check('a value from the environment is masked in any shape', maskLine(`plain ${envValue} text`, { secrets: secretValues({ FIXTURE_TOKEN: envValue, PWD: '/some/folder' }) }) === 'plain <redacted> text');
  check('an ordinary line is kept', maskLine('[web] [out] GET /api/health 200 in 12ms') === '[web] [out] GET /api/health 200 in 12ms');
  const long = [];
  const cut = lineMasker((l) => long.push(l));
  for (const chunk of [`${'word '.repeat(2000)}FIXTURE_TOKEN=${envValue}`, ` ${envValue}`, '\nnext\n']) cut.push(Buffer.from(chunk));
  check('the rest of an endless line is dropped', long.length === 2 && long[1] === 'next' && !long.join('').includes(envValue), long.map((l) => l.length));
  const pem = [];
  const block = lineMasker((l) => pem.push(l));
  const edge = (word) => `-----${word} ${'PRIVATE'} KEY-----`;
  block.push(Buffer.from(`${edge('BEGIN')}\n${envValue}\n${edge('END')}\nafter\n`));
  check('a private key block is one masked line', pem.join('|') === '<redacted private key>|after', pem);

  // ---- whose claim it is
  const here = path.join(tmp, 'claims', 'original'), copy = path.join(tmp, 'claims', 'copy');
  const claim = newRecord({ ws: here, port: 1, runner: { pid: 5, birth: 'x', born: 1 }, nonce: 'n' });
  for (const ws of [here, copy]) write(backgroundFile(ws), JSON.stringify(claim));
  check('a claim belongs to the workspace it names, not to a copy of the folder', backgroundRecord(here)?.nonce === 'n' && backgroundRecord(copy) === null);

  // ---- what an end may reach: 1 has ended and another process has its number; only the numbers are made up here
  const row = (n, parent, born, birth = `b${born}`) => ({ pid: 5_000_000 + n, ppid: 5_000_000 + parent, birth, born });
  const root = row(1, 9, 10), early = row(2, 1, 11), late = row(3, 1, 40), below = row(4, 3, 55);
  const strangers = [row(1, 8, 50, 'another process'), row(5, 1, 60), row(6, 5, 61)];
  const now = new Map([early, late, below, ...strangers].map((r) => [r.pid, r])), ended = [], kill = process.kill;
  process.kill = (pid) => { ended.push(pid - 5_000_000); now.delete(pid); };
  try { check("an end leaves out a process that got an ended one's number, and what it started", await endTree(root, { seen: [root, early], graceMs: 0, snapshot: () => new Map(now) }) && [...new Set(ended)].sort().join() === '2,3,4', ended); } finally { process.kill = kill; }

  // ---- the process group: 1 is the runner and has ended, 2 lost its parent and is still in the group
  const grouped = (r, leader) => ({ ...r, pgid: leader });
  const endIn = async (rows, options, extra = () => []) => {
    const live = new Map(rows.map((r) => [r.pid, r])), hit = [];
    process.kill = (pid) => { hit.push(pid); live.delete(pid); };
    try { return { gone: await endTree(root, { graceMs: 0, ...options, snapshot: () => new Map([...live.values(), ...extra()].map((r) => [r.pid, r])) }), hit }; } finally { process.kill = kill; }
  };
  const orphan = grouped(row(2, 0, 11), root.pid);
  let end = await endIn([orphan], { seen: [root] });
  check('an end reaches what is left of the process group', end.gone && [...new Set(end.hit)].join() === String(orphan.pid), end);
  end = await endIn([orphan, grouped(row(1, 8, 50, 'another process'), root.pid)], { seen: [root] });
  check('a group whose number belongs to another process is left alone', end.gone && !end.hit.length, end);
  // On macOS the runner's own `ps` is in the runner's group, a new one in every list.
  const me = { pid: process.pid, ppid: 0, pgid: process.pid, birth: 'me', born: 1 };
  let lists = 0;
  end = await endIn([me, grouped({ ...root, ppid: me.pid }, me.pid)], { leader: me, seen: [root] }, () => [grouped({ ...row(100 + ++lists, 0, 70), ppid: me.pid }, me.pid)]);
  check('the runner does not take its own process list for something left over', end.gone && [...new Set(end.hit)].join() === String(root.pid), end);

  // ---- arguments
  const args = ['-d', '--port', '1234', '--timeout', '30', '--restart'];
  const flags = takeStartFlags(args);
  check('start flags leave the other arguments', flags.background && flags.restart && flags.timeoutS === 30 && args.join() === '--port,1234');
  for (const bad of [['--timeout', '30'], ['-d', '--timeout', '0'], ['-d', '--timeout']]) assert.throws(() => takeStartFlags(bad), /invalid-start-arguments/);
  check('logs arguments', JSON.stringify(parseLogsArgs(['-f', '--lines', '5', '--component', 'mcp'])) === '{"follow":true,"lines":5,"component":"mcp"}');
  for (const bad of [['--lines', 'x'], ['--lines'], ['extra'], ['--component']]) assert.throws(() => parseLogsArgs(bad), /invalid-logs-arguments/);
  write(path.join(dir, 'pack-demo.log'), '');
  check('components name the roles and the pack services', components(dir).join() === 'dashboard,mcp,scheduler,pack-demo');

  // ---- status
  check('uptime reads in two units', [null, 4000, 65_000, 3_900_000, 90_000_000].map(uptime).join() === '-,4s,1m 5s,1h 5m,1d 1h');
  check('an adapter report is taken field by field', adapterComponents({ schema: 'other', components: [] }) === null &&
    JSON.stringify(adapterComponents({ schema: 'dodd.adapter-status/1', components: [{ name: 'Bad Name', state: 'running' }, { name: 'tunnel', state: 'running', pid: 'x', port: -1, detail: 'a\u001b[31mb' }] })) ===
    '[{"name":"tunnel","state":"running","pid":null,"port":null,"uptimeMs":null,"detail":"a [31mb"}]');
}

// ------------------------------------------------------------- processes ----
async function faults() {
  const base = { code: 1, ready: true, restarts: 0 };
  const why = (more) => { const r = afterExit({ ...base, ...more }); return r.restart ? `restart ${r.waitMs}` : `${r.gaveUp ? 'gave up: ' : ''}${r.why}`; };
  check('a crash is restarted after growing waits', [0, 1, 2].every((n) => why({ restarts: n }) === `restart ${RESTART_WAITS_MS[n]}`) && RESTART_WAITS_MS[0] < 60_000);
  check('after the last restart Dodd stays off and says why', /^gave up: .*after 3 restarts \(last exit 1\); Dodd stays off$/.test(why({ restarts: 3 })));
  // The noted processes: a later dashboard is found, what ended is forgotten, nothing through an ended parent.
  const proc = (pid, ppid, born) => [pid, { pid, ppid, born, birth: String(born), pgid: 0 }];
  const noted = new Map(), leader = { pid: 999_999, birth: '0' };
  renewTree(noted, 10, leader, new Map([proc(10, process.pid, 1), proc(11, 10, 2), proc(12, 11, 3)]));
  renewTree(noted, 10, leader, new Map([proc(10, process.pid, 1), proc(11, 10, 2), proc(13, 11, 4)]));
  const renewed = [...noted.keys()].join();
  renewTree(noted, 10, leader, new Map([proc(10, process.pid, 1), proc(13, 11, 4), proc(14, 11, 5)]));
  check('the noted processes follow the tree, and none is found through a parent that has ended', renewed === '10,11,13' && [...noted.keys()].join() === '10,13', { renewed, now: [...noted.keys()] });
  const roles = path.join(tmp, 'role records'), since = Date.parse('2026-01-01T00:00:00.000Z');
  const role = (name, pid, at) => write(path.join(roles, '.dodd/run', `role-${name}.json`), JSON.stringify({ pid, startedAt: at }));
  role('web', 1, '2025-12-31T00:00:00.000Z');
  const none = roleSignature(roles, since);
  role('web', 2, '2026-01-01T00:00:01.000Z');
  const up = roleSignature(roles, since);
  role('web', 3, '2026-01-01T00:00:02.000Z');
  check('the supervisor records show a restart, and an earlier run\'s records count as none', none === '' && up !== '' && roleSignature(roles, since) !== up, { none, up });
  check('the process list is read after a restart, else after 10 minutes, or 1 where nothing tells',
    lookDue({ signature: 'b', seen: 'a', ageMs: 0 }) && !lookDue({ signature: 'a', seen: 'a', ageMs: 599_000 }) && lookDue({ signature: 'a', seen: 'a', ageMs: 600_000 }) &&
    !lookDue({ signature: '', seen: '', ageMs: 59_000 }) && lookDue({ signature: '', seen: '', ageMs: 60_000 }));

  // A start that ends after its dashboard answered and before its runner noted it: nothing runs.
  const gone = path.join(tmp, 'ends at once'), gonePort = await freePort(), script = path.join(tmp, 'answers-then-ends.mjs');
  write(path.join(gone, 'dodd.config.yaml'), 'instance:\n  name: fixture\n  kind: personal\n');
  write(script, `import http from 'node:http';
const [port, config] = process.argv.slice(2);
http.createServer((req, res) => res.end(JSON.stringify(req.url.startsWith('/api/health') ? { schema: 'dodd.health/1', roles: { web: { pid: process.pid } } } : { path: config }))).listen(Number(port), '127.0.0.1');
setTimeout(() => process.exit(3), 8000);
`);
  const stand = () => { const child = spawn(process.execPath, [script, String(gonePort), path.join(gone, 'dodd.config.yaml')], { stdio: 'ignore', windowsHide: true }); return { child, pid: () => child.pid }; };
  const said = [], { log: print, error } = console;
  console.log = console.error = (line) => said.push(String(line));
  let code;
  try { code = await startBackground({ ws: gone, port: gonePort, strategy: 'standard', command: [], env, timeoutS: 60, stop: async () => 0, start: stand }); }
  finally { Object.assign(console, { log: print, error }); }
  check('a start that ends before its runner has noted it is a failed start', code === 3 && /did not start in the background: the start ended with 3/.test(said.join('\n')) && !/Dodd runs in the background/.test(said.join('\n')), { code, said });
  check('a port that stays taken is named, not called a crash', /could not start: the port is taken by another program/.test(afterExit({ code: 2, ready: true, taken: 'another program', restarts: 3 }).why));
  // A staging copy whose background start runs without a dashboard (here: this process stands in as its runner).
  const org = path.join(tmp, 'staging org'), copy = path.join(org, 'dev', 'dodd'), idle = await freePort();
  for (const dir of [path.join(org, 'dodd', 'content'), path.join(org, 'dev', 'dodd-core'), copy]) fs.mkdirSync(dir, { recursive: true });
  write(backgroundFile(copy), JSON.stringify(newRecord({ ws: copy, port: idle, strategy: 'staging', runner: processSnapshot().get(process.pid), nonce: 'n', startedAt: new Date().toISOString() })));
  const refresh = spawnSync(process.execPath, [path.join(CORE, 'ops/scripts/staging.mjs'), 'refresh', '--org', org, '--ws', path.join(org, 'dodd'), '--port', String(idle)], { encoding: 'utf8', env, timeout: 60_000, windowsHide: true });
  check('staging refresh refuses at once while a background start of the copy runs, and names the stop with its workspace', refresh.status === 1 && /a background start of the staging copy runs/.test(refresh.stderr) && refresh.stderr.includes(`staging.mjs stop --ws "`), refresh);
  // A claim that cannot be checked: neither refresh nor a stop may go on as if nothing ran.
  write(backgroundFile(copy), '{');
  const damaged = spawnSync(process.execPath, [path.join(CORE, 'ops/scripts/staging.mjs'), 'refresh', '--org', org, '--ws', path.join(org, 'dodd'), '--port', String(idle)], { encoding: 'utf8', env, timeout: 60_000, windowsHide: true });
  check('staging refresh refuses while the claim cannot be checked, and names it', damaged.status === 1 && damaged.stderr.includes(backgroundFile(copy)) && /cannot be checked/.test(damaged.stderr), damaged);
  const stopped = async () => {
    const lines = [], { error: print } = console;
    console.error = (line) => lines.push(String(line));
    try { return { status: await stopBackground({ ws: copy, port: idle, stop: async () => 0, waitMs: 400 }), said: lines.join('\n') }; }
    finally { console.error = print; }
  };
  for (const [what, content] of [['cut short', '{'], ['without its fields', '{"kind":"dodd-background"}']]) {
    write(backgroundFile(copy), content);
    const r = await stopped();
    check(`a stop with a claim ${what} that no runner answers says so and fails`, r.status === 1 && /could not make sure/.test(r.said) && r.said.includes(backgroundFile(copy)), r);
  }
  fs.rmSync(backgroundFile(copy));
  fs.mkdirSync(backgroundFile(copy));
  check('a claim that cannot be opened is one that cannot be read', claimUnread(copy) === backgroundFile(copy));
  fs.rmSync(stopFile(copy), { force: true });
  fs.mkdirSync(stopFile(copy));
  const untold = await stopped();
  check('a stop that cannot tell the background start says so and fails', untold.status === 1 && /could not be told/.test(untold.said), untold);
  fs.rmSync(stopFile(copy), { recursive: true });
  fs.rmSync(backgroundFile(copy), { recursive: true });
  write(backgroundFile(copy), JSON.stringify(newRecord({ ws: org, port: idle, strategy: 'standard', runner: processSnapshot().get(process.pid), nonce: 'n' })));
  write(backgroundFile(copy), JSON.stringify(newRecord({ ws: copy, port: idle, strategy: 'staging', runner: processSnapshot().get(process.pid), nonce: 'n' })));
  const { error: loud } = console;
  console.error = () => {};
  try { check('a doubt is not over while a background start still runs', await stopConfirmed(copy, { file: backgroundFile(copy) }, 300) === false); }
  finally { console.error = loud; }
  write(backgroundFile(copy), JSON.stringify(newRecord({ ws: org, port: idle, strategy: 'standard', runner: processSnapshot().get(process.pid), nonce: 'n' })));
  check('no claim, and another workspace\'s complete claim, are no doubt', claimUnread(copy) === null && claimUnread(path.join(org, 'none')) === null);
  check('no crash: a stop, a good end, a signal, a start that never came up',
    [{ stopped: true }, { code: 0 }, { ending: true }, { ready: false }].every((m) => !afterExit({ ...base, ...m }).restart));

  const self = processSnapshot().get(process.pid);
  check('the start time of a process is read on this system', Math.abs(startedAtMs(self) - (Date.now() - process.uptime() * 1000)) < 5000, [startedAtMs(self), Date.now() - process.uptime() * 1000]);
  const part = (fields) => adapterComponents({ schema: 'dodd.adapter-status/1', components: [{ name: 'tunnel', state: 'running', pid: process.pid, ...fields }] })[0];
  check('fault 4: a pid that another, younger process has got does not read as running',
    part({ uptimeMs: 1000 }).state === 'running' && part({ uptimeMs: 3 * 3_600_000 }).state === 'stopped' && part({}).state === 'unknown', [part({ uptimeMs: 1000 }), part({ uptimeMs: 3 * 3_600_000 }), part({})]);

  const entry = path.join(tmp, 'status-adapter.mjs'), how = path.join(tmp, 'status-how');
  write(entry, `import fs from 'node:fs';
    const how = fs.readFileSync(${JSON.stringify(how)}, 'utf8'), verb = process.argv[2];
    if (how === 'early') { const config = null; config.read(); }
    if (how === 'released' && verb !== 'start') { console.error('Unknown adapter action.'); process.exit(1); }
    if (verb !== 'status' || how === 'none') { console.error('Unknown adapter action: ' + verb); process.exit(1); }
    if (how === 'hang') { process.on('SIGTERM', () => {}); setInterval(() => {}, 1000); }
    else if (how === 'crash') { const broken = null; broken.parts(); }
    else if (how === 'garbage') console.log('not json');
    else console.log(JSON.stringify({ schema: 'dodd.adapter-status/1', components: [] }));`);
  const ask = (mode, timeoutMs = 10_000) => { write(how, mode); const from = Date.now(); return { report: adapterStatus({ entry, ws: tmp, core: CORE, port: 1, env: process.env, timeoutMs }), ms: Date.now() - from }; };
  check('an adapter without the status verb is no failure', ask('none').report === null && ask('released').report === null && ask('ok').report.schema === 'dodd.adapter-status/1');
  check('an adapter that crashes before it looks at the verb is a failure', ask('early').report?.failed === 'failed (exit 1)', ask('early'));
  check('fault 1: a status check that crashes or prints no JSON is a failure, not a missing verb',
    ask('crash').report?.failed === 'failed (exit 1)' && ask('garbage').report?.failed === 'is not JSON', [ask('crash'), ask('garbage')]);
  const hung = ask('hang', 1500);
  check('fault 3: a hung status check that ignores SIGTERM ends at the time limit', /did not come within/.test(hung.report?.failed) && hung.ms < 6000, hung);
}

const workspaces = [];
const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(DODD_|JARVIS_|PORT$|NODE_OPTIONS$)/i.test(k)));
const env = { ...clean, DODD_NO_BROWSER: '1', DODD_SCHEDULER: '0', DODD_MCP_HTTP: '0', FIXTURE_API_KEY: envValue };
const argv = (core, ws, args) => [path.join(core, 'ops/scripts/dodd.mjs'), ...args, '--ws', ws, '--core', core];
/** Run a command to its end. Its pipes matter: a background start that kept them open would hang here. */
const dodd = (core, ws, args, opts) => node(argv(core, ws, args), opts);
async function node(args, { timeoutMs = 180_000, env: more } = {}) {
  const c = spawn(process.execPath, args, { cwd: tmp, env: { ...env, ...more }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  let output = '';
  for (const stream of [c.stdout, c.stderr]) stream.on('data', (d) => { output += d; });
  const status = await Promise.race([new Promise((resolve) => c.once('close', resolve)), sleep(timeoutMs, 'timed out', { ref: false })]);
  if (status === 'timed out') c.kill();
  return { status, output };
}
/** A restart from the dashboard: the updater, copied outside the core. It gives a background start 15 s here. */
async function restartOnly(core, ws, port) {
  const copy = path.join(tmp, 'updater.mjs');
  fs.copyFileSync(path.join(core, 'ops/scripts/update.mjs'), copy);
  const r = await node([copy, '--restart-only', '--ws', ws, '--core', core, '--port', String(port)], { env: { DODD_UPDATE_START_WAIT_MS: '2500' } });
  return { ...r, state: readJson(path.join(ws, '.dodd/updates/status.json'))?.state };
}
/** What the updater asks before it stops: was this dashboard a background start? */
const selects = async (core, ws, port) => JSON.parse((await node([path.join(core, 'ops/scripts/adapter-action.mjs'), 'select', '', ws, core, String(port)])).output).background;
/** Everything below the live runner now, by OS identity. */
function tree(ws) {
  const rows = processSnapshot();
  const record = liveBackground(ws, { snapshot: () => rows });
  return record ? { record, rows: [...rows.values()].filter((r) => chainTo(r.pid, record.runner.pid, rows)) } : null;
}
const gone = (rows) => until(() => { const now = processSnapshot(); return rows.every((r) => !sameProcess(r, now.get(r.pid))); });
const logText = (ws) => startLogs(logDirOf(ws)).map((f) => fs.readFileSync(f.file, 'utf8')).join('');
/** Processes of the tree that own a visible window (Windows). */
function visibleWindows(rows) {
  const script = `Add-Type -TypeDefinition 'using System;using System.Collections.Generic;using System.Runtime.InteropServices;public static class W{delegate bool P(IntPtr h,IntPtr l);[DllImport("user32.dll")]static extern bool EnumWindows(P p,IntPtr l);[DllImport("user32.dll")]static extern bool IsWindowVisible(IntPtr h);[DllImport("user32.dll")]static extern uint GetWindowThreadProcessId(IntPtr h,out uint p);public static string All(){var s=new List<string>();EnumWindows((h,l)=>{if(IsWindowVisible(h)){uint p;GetWindowThreadProcessId(h,out p);s.Add(p.ToString());}return true;},IntPtr.Zero);return String.Join(",",s);}}'; [W]::All()`;
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { encoding: 'utf8', windowsHide: true, timeout: 60_000 });
  assert.equal(r.status, 0, r.stderr);
  const pids = r.stdout.trim().split(',').map(Number);
  return rows.filter((row) => pids.includes(row.pid));
}

const dashboardFixture = `import fs from 'node:fs'; import http from 'node:http'; import path from 'node:path'; import { spawn } from 'node:child_process';
  const port = Number(process.env.FIXTURE_PORT ?? process.env.PORT), ws = process.env.DODD_HOME;
  if (!port || (port >= 38472 && port <= 38476)) throw new Error('unsafe port');
  // As the dashboard's own MCP server does, this one ends with its parent. No windowsHide on purpose.
  const mcp = spawn(process.execPath, ['-e', 'process.stdin.resume(); process.stdin.on("end", () => process.exit())'], { stdio: ['pipe', 'inherit', 'inherit'] });
  fs.writeFileSync(path.join(ws, '.dodd/fixture-dashboard.json'), JSON.stringify({ pid: process.pid, mcp: mcp.pid }));
  const token = Buffer.from(JSON.stringify({ a: 'fixture-account', t: 'fixture-tunnel', s: 'fixture-value' })).toString('base64');
  process.stdout.write('settings token ' + token.slice(0, 20));
  setTimeout(() => process.stdout.write(token.slice(20) + '\\nFIXTURE_API_KEY=' + process.env.FIXTURE_API_KEY + '\\nfixture dashboard up\\n'), 60);
  const answers = { '/api/health': { schema: 'dodd.health/1', roles: { web: { pid: process.pid, uptimeMs: 1000 }, mcp: { live: true, state: 'ready', pid: mcp.pid, uptimeMs: 900 }, scheduler: { live: false, state: 'disabled', reason: 'DODD_SCHEDULER=0', pid: null } } }, '/api/workspace-config': { path: path.join(ws, 'dodd.config.yaml'), error: null } };
  const server = http.createServer((req, res) => { const body = answers[req.url.split('?')[0]]; res.statusCode = body ? 200 : 404; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(body ?? {})); });
  setTimeout(() => server.listen(port, '127.0.0.1'), 300);
  process.on('SIGTERM', () => process.exit(0));
`;
const adapterFixture = `import fs from 'node:fs'; import path from 'node:path'; import { spawn } from 'node:child_process';
  const [verb, ...args] = process.argv.slice(2);
  // Like the Cloudflare pack 0.6.2: only these options, and no status verb unless a test turns it on.
  for (let i = 0; i < args.length; i += 2) if (!['--ws', '--core', '--port'].includes(args[i])) throw new Error('Invalid adapter arguments.');
  const option = (n) => args[args.indexOf(n) + 1], ws = option('--ws'), port = option('--port');
  const mode = fs.existsSync(path.join(ws, 'mode')) ? fs.readFileSync(path.join(ws, 'mode'), 'utf8') : 'ok';
  const owner = path.join(ws, '.dodd/fixture-owner'), request = path.join(ws, '.dodd/fixture-stop');
  if (verb === 'check') { console.log('ready'); process.exit(0); }
  if (verb === 'stop') {
    if (!fs.existsSync(owner)) process.exit(0);
    fs.writeFileSync(request, '');
    for (let i = 0; i < 100 && fs.existsSync(owner); i++) await new Promise((r) => setTimeout(r, 50));
    process.exit(fs.existsSync(owner) ? 1 : 0);
  }
  const statusMode = fs.existsSync(path.join(ws, 'status-mode')) ? fs.readFileSync(path.join(ws, 'status-mode'), 'utf8') : '';
  if (verb === 'status' && statusMode === 'crash') { const broken = null; broken.parts(); }
  if (verb === 'status' && statusMode === 'hang') { process.on('SIGTERM', () => {}); await new Promise((r) => setTimeout(r, 120_000)); }
  if (verb === 'status' && statusMode === 'port') { console.log(JSON.stringify({ schema: 'dodd.adapter-status/1', components: [{ name: 'proxy', state: 'running', detail: 'asked for ' + port }] })); process.exit(0); }
  if (verb === 'status' && fs.existsSync(path.join(ws, 'reports'))) {
    const part = (name, pid) => ({ name, state: 'running', pid, port: null, uptimeMs: 5000, detail: null });
    console.log(JSON.stringify({ schema: 'dodd.adapter-status/1', components: [part('tunnel', Number(fs.readFileSync(owner, 'utf8'))), part('proxy', 0x7ffffffe)] }));
    process.exit(0);
  }
  if (verb !== 'start') throw new Error('Unknown adapter action.');
  console.log('adapter start, mode ' + mode);
  if (mode === 'no-sqlite') {
    console.log('[ensure-native] better-sqlite3 cannot load on this Node runtime; fetching its prebuilt binary.');
    for (let i = 0; i < 20; i++) console.log('a line of another program'); // the start gives only the last 20 lines
    console.error('[ensure-native] x.tar.gz could not be fetched: the download stopped before its end.\\n[ensure-native] gave up after 3 tries and 50 s.\\n[ensure-native] better-sqlite3 still does not load. You can build it from source in');
    process.exit(1);
  }
  if (mode === 'fail') { console.error('the fixture build is missing'); process.exit(3); }
  const start = (...a) => spawn(process.execPath, a, { cwd: ws, env: { ...process.env, DODD_HOME: ws, FIXTURE_PORT: port }, stdio: 'inherit', windowsHide: true });
  const helper = start('-e', 'setInterval(() => {}, 1000)');
  // Said only now: the line about the mode can be in the log before the helper exists.
  if (mode === 'hang') { console.log('helper up'); setInterval(() => {}, 1000); }
  else {
    fs.rmSync(request, { force: true });
    fs.writeFileSync(owner, String(process.pid));
    const app = start(path.join(import.meta.dirname, 'dashboard.mjs'));
    const timer = setInterval(() => { if (fs.existsSync(request)) app.kill(); }, 50);
    process.on('SIGTERM', () => app.kill());
    app.once('close', (code) => {
      clearInterval(timer);
      helper.once('close', () => { fs.rmSync(owner, { force: true }); console.log('adapter over'); process.exit(fs.existsSync(request) ? 0 : code || 1); });
      helper.kill();
    });
  }
`;

async function adapter() {
  const make = (name) => {
    const ws = path.join(tmp, name);
    for (const dir of ['content', '.dodd']) fs.mkdirSync(path.join(ws, dir), { recursive: true });
    write(path.join(ws, 'dodd.config.yaml'), 'instance:\n  name: fixture\n  kind: personal\nlaunch:\n  strategy: fixture-launch\nmoduleRoots:\n  - modules\n');
    write(path.join(ws, 'modules/fixture-launch/dodd.module.yaml'), 'name: fixture-launch\nlaunchAdapter:\n  version: 1\n  entry: adapter.mjs\n');
    write(path.join(ws, 'modules/fixture-launch/dashboard.mjs'), dashboardFixture);
    write(path.join(ws, 'modules/fixture-launch/adapter.mjs'), adapterFixture);
    workspaces.push(ws);
    return ws;
  };
  const ws = make('adapter workspace'), port = await freePort(), at = ['--port', String(port)];
  const facts = () => readJson(path.join(ws, '.dodd/fixture-dashboard.json'));
  const run = (...args) => dodd(CORE, ws, args);

  let r = await run('logs');
  check('logs without a log says how to get one', r.status === 1 && /No log yet/.test(r.output), r);
  r = await run('status', ...at);
  check('status before a start: not running, exit 3', r.status === 3 && /does not run/.test(r.output), r);
  r = await run('start', '--background', '--plan', '--json', ...at);
  check('the plan names a background start and starts nothing', r.status === 0 && JSON.parse(r.output).background === true && !await listening(port), r);

  r = await run('start', '--background', ...at);
  check('adapter: a background start returns 0 once the dashboard answers', r.status === 0 && await listening(port) && r.output.includes(`http://localhost:${port}`), `${r.output}\n${logText(ws)}`);
  await readyTimes(ws, 1); // the runner has read the process list by then: none of its own is in the tree
  const up = tree(ws), first = facts();
  check('adapter: dashboard, MCP and helper outlive the command, under the runner', up && [first.pid, first.mcp].every((pid) => up.rows.some((x) => x.pid === pid)) && up.rows.length >= 6, up?.rows.length);
  if (process.platform === 'win32') check('no process of a background start owns a visible window', visibleWindows(up.rows).length === 0, visibleWindows(up.rows));
  await until(() => logText(ws).includes('fixture dashboard up'));
  check('adapter: no secret reaches the log', /settings token <redacted>/.test(logText(ws)) && /FIXTURE_API_KEY=<redacted>/.test(logText(ws)) && !logText(ws).includes(envValue) && !logText(ws).includes(tunnelToken.slice(20, 40)), logText(ws));

  for (const extra of [['--background'], []]) {
    r = await run('start', ...extra, ...at);
    check(`adapter: a second start${extra.length ? ' in the background' : ''} says it runs and starts nothing`, r.status === 0 && /already runs/.test(r.output) && r.output.includes(`http://localhost:${port}`) && facts().pid === first.pid, r);
  }
  const status = async (...args) => { const out = await run('status', '--json', ...args); return { code: out.status, ...JSON.parse(out.output) }; };
  const part = (s, name) => s.components.find((c) => c.name === name);
  let s = await status(...at);
  check('adapter: status lists each part of a background start', s.code === 0 && s.healthy && s.mode === 'background' && part(s, 'dashboard').pid === first.pid && part(s, 'dashboard').port === port &&
    part(s, 'mcp').pid === first.mcp && part(s, 'scheduler').state === 'off' && part(s, 'runner').pid === up.record.runner.pid && part(s, 'runner').uptimeMs > 0 && /does not report its own parts/.test(s.note), s);
  write(path.join(ws, 'reports'), '');
  s = await status(...at);
  check("adapter: status adds the adapter's own report, and a dead pid in it is stopped", s.code === 0 && part(s, 'tunnel').state === 'running' && part(s, 'proxy').state === 'stopped' && part(s, 'proxy').pid === null && !s.healthy && s.note === null, s);
  fs.rmSync(path.join(ws, 'reports'));
  write(path.join(ws, 'status-mode'), 'crash');
  s = await status(...at);
  check('fault 1: a crashed status check of the adapter is not "Health: ok"', s.code === 0 && !s.healthy && part(s, 'adapter')?.state === 'unknown' && /status report failed/.test(part(s, 'adapter').detail), s);
  write(path.join(ws, 'status-mode'), 'port');
  s = await status('--port', String(await freePort()));
  check('fault 2: the adapter is asked about the port Dodd runs on, not the one in the question', s.port === port && part(s, 'proxy')?.detail === `asked for ${port}`, s);
  fs.rmSync(path.join(ws, 'status-mode'));
  r = await run('status', ...at);
  check('status reads as a table with one health line', r.status === 0 && /COMPONENT +STATE +PID +PORT +UPTIME/.test(r.output) && /^Health: ok$/m.test(r.output), r);
  const otherPort = await freePort();
  r = await run('start', '-d', '--port', String(otherPort));
  check('adapter: a start on another port names the running one', r.status === 2 && r.output.includes(`http://localhost:${port}`) && !await listening(otherPort), r);
  r = await dodd(CORE, make('other workspace'), ['start', '-d', ...at]);
  check("another workspace's dashboard on the port is named as that", r.status === 2 && /another workspace/.test(r.output) && facts().pid === first.pid, r);

  r = await run('logs', '--lines', '3');
  check('logs prints the last lines', r.status === 0 && r.output.trim().split('\n').length === 3 && /fixture dashboard up/.test(r.output), r);
  r = await run('logs', '--component', 'scheduler');
  check('adapter: one log, and --component says so', r.status === 2 && /adapter\/fixture-launch/.test(r.output), r);

  // A copy of the folder made while Dodd runs in the original: it carries the original's claim and nothing else of it.
  const copied = path.join(tmp, 'copied workspace');
  fs.cpSync(ws, copied, { recursive: true });
  for (const name of ['fixture-owner', 'fixture-dashboard.json']) fs.rmSync(path.join(copied, '.dodd', name), { force: true });
  workspaces.push(copied);
  assert.ok(readJson(backgroundFile(copied))?.runner.pid === up.record.runner.pid, 'the copy holds the claim');
  const original = async () => { const now = processSnapshot(); return up.rows.every((x) => sameProcess(x, now.get(x.pid))) && await listening(port); };
  r = await dodd(CORE, copied, ['stop', ...at]);
  check("a copied workspace: stop on the original's port leaves the original running", await original(), r);
  r = await dodd(CORE, copied, ['status', ...at]);
  check("a copied workspace: status does not call the original's Dodd its own", r.status === 3 && /does not run for this workspace/.test(r.output) && /another workspace/.test(r.output) && !r.output.includes('COMPONENT'), r);
  r = await dodd(CORE, copied, ['logs', '--lines', '1']);
  check('a copied workspace: logs says that no background start runs here', r.status === 0 && /does not run in the background now/.test(r.output), r);
  const copyPort = await freePort();
  r = await dodd(CORE, copied, ['start', '-d', '--port', String(copyPort)]);
  check('a copied workspace: it starts its own Dodd beside the original', r.status === 0 && await listening(copyPort) && tree(copied)?.record.runner.pid !== up.record.runner.pid && await original(), r);
  const copyTree = tree(copied);
  // The original's supervisor, as the copied control address and token reach it.
  const supervisor = http.createServer((req, res) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ schema: 'dodd.supervisor.status/1', roles: { web: { state: 'ready', pid: first.pid, port }, scheduler: { state: 'ready', pid: first.mcp } } })); }).listen(0, '127.0.0.1');
  await new Promise((resolve) => supervisor.once('listening', resolve));
  write(path.join(copied, '.dodd/run/status.json'), JSON.stringify({ supervisor: { controlPort: supervisor.address().port } }));
  write(path.join(copied, '.dodd/run/control-token'), 'fixture');
  r = await dodd(CORE, copied, ['status', '--json', '--port', String(copyPort)]);
  const parts = JSON.parse(r.output).components;
  check("a copied workspace: status lists its own parts, not the original supervisor's", r.status === 0 && parts.find((c) => c.name === 'dashboard').pid === readJson(path.join(copied, '.dodd/fixture-dashboard.json')).pid && !parts.some((c) => [first.pid, first.mcp].includes(c.pid)), r);
  for (const name of ['status.json', 'control-token']) fs.rmSync(path.join(copied, '.dodd/run', name));
  await new Promise((resolve) => supervisor.close(resolve));
  r = await dodd(CORE, copied, ['stop', '--port', String(copyPort)]);
  check('a copied workspace: stop ends its own Dodd only', r.status === 0 && await gone(copyTree?.rows ?? []) && await original(), r);

  r = await run('start', '-d', '--restart', ...at);
  check('--restart stops, then starts again', r.status === 0 && facts().pid !== first.pid && await gone(up.rows), r);

  const old = tree(ws);
  r = await restartOnly(CORE, ws, port);
  const again = tree(ws);
  check('adapter: a restart from the dashboard keeps a background start in the background', r.status === 0 && r.state === 'restarted' && await listening(port) && await gone(old.rows) &&
    again?.rows.some((x) => x.pid === facts().pid), { ...r, log: logText(ws).slice(-1500) });
  if (process.platform === 'win32') check('... and without a window', visibleWindows(again.rows).length === 0, visibleWindows(again.rows));
  write(path.join(ws, 'mode'), 'fail');
  r = await restartOnly(CORE, ws, port);
  check('adapter: one that fails says so and names the output', r.status === 1 && r.state === 'failed' && /start --background ended with 3; its output is in /.test(r.output) && !liveBackground(ws) && !await listening(port) && await gone(again.rows) &&
    /the fixture build is missing/.test(fs.readFileSync(/its output is in (.*\.log)/.exec(r.output)[1], 'utf8')), r);
  fs.rmSync(path.join(ws, 'mode'));
  r = await run('start', '-d', ...at);

  write(path.join(ws, 'mode'), 'no-sqlite');
  r = await restartOnly(CORE, ws, port);
  check("adapter: a background start that can't fetch SQLite's file: the restart names the reason", r.status === 1 && r.state === 'failed' && /without SQLite's program file: x\.tar\.gz could not be fetched: the download stopped before its end\. gave up after 3 tries and 50 s\. The output is in /.test(r.output) && !await listening(port), r);
  fs.rmSync(path.join(ws, 'mode'));
  r = await run('start', '-d', ...at);

  const before = tree(ws);
  r = await run('stop', ...at);
  check('adapter: stop ends the dashboard, MCP, the helper and the runner', r.status === 0 && await gone(before.rows) && !fs.existsSync(backgroundFile(ws)) && !await listening(port), r);
  r = await run('stop', ...at);
  check('adapter: a second stop is a no-op', r.status === 0, r);

  // Called through a shell by a program that reads its output until everything has closed it, as agents and
  // installers do: it gets control back while Dodd runs, and Dodd outlives that shell.
  const quoted = argv(CORE, ws, ['start', '-d', ...at]).map((a) => `'${a}'`).join(' ');
  const from = Date.now(), [shell, ...shellArgs] = process.platform === 'win32' ? ['powershell.exe', '-NoProfile', '-NonInteractive', '-Command', `& '${process.execPath}' ${quoted}; exit $LASTEXITCODE`] : ['sh', '-c', `'${process.execPath}' ${quoted}; exit $?`];
  const caller = spawnSync(shell, shellArgs, { cwd: tmp, env, encoding: 'utf8', windowsHide: true, timeout: 90_000 });
  check('a program that reads the output of the start gets control back, and Dodd goes on', caller.status === 0 && !caller.error && /runs in the background/.test(caller.stdout) && await listening(port) && tree(ws), { ms: Date.now() - from, status: caller.status, error: caller.error?.code, out: caller.stdout, err: caller.stderr });
  await sleep(1000);
  const called = tree(ws), helper = process.platform === 'win32' ? processSnapshot().get(called?.record.runner.ppid) : null;
  check('nothing of that call is left but the runner and what it runs', called?.rows.some((x) => x.pid === facts().pid) && !(helper && helper.born <= called.record.runner.born) && await listening(port), called?.rows);
  r = await run('stop', ...at);
  check('stop ends it', r.status === 0 && await gone(called.rows) && !await listening(port), r);

  // Started by a program that ends everything it has started as one group: its process group on POSIX, its tree on
  // Windows. (A Windows job object that kills its members is the documented exception: nothing leaves that one.)
  const holder = spawn(process.execPath, ['-e', `require('node:child_process').spawn(process.execPath, JSON.parse(process.argv[1]), { stdio: 'inherit', windowsHide: true }).once('close', (code) => console.log('start ended with ' + code)); setInterval(() => {}, 1000);`,
    JSON.stringify(argv(CORE, ws, ['start', '-d', ...at]))], { cwd: tmp, env, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true });
  let told = '';
  holder.stdout.on('data', (d) => { told += d; });
  await until(() => /start ended with/.test(told), 60_000);
  const ending = new Promise((resolve) => holder.once('exit', resolve));
  if (process.platform === 'win32') spawnSync('taskkill.exe', ['/PID', String(holder.pid), '/T', '/F'], { windowsHide: true, timeout: 60_000 });
  else process.kill(-holder.pid, 'SIGKILL');
  await ending;
  await sleep(1000);
  const crashing = tree(ws);
  check('a background start survives a kill of the group it was started from', /start ended with 0/.test(told) && crashing?.rows.some((x) => x.pid === facts().pid) && await listening(port), told);
  await until(() => logText(ws).split(' background start: ').at(-1).includes('[runner] dashboard ready'), 60_000);
  const launcher = Number(fs.readFileSync(path.join(ws, '.dodd/fixture-owner'), 'utf8')), below = startedBy(tree(ws), launcher), crashed = facts().pid;
  process.kill(crashed, 'SIGKILL');
  check('adapter: a dashboard crash ends the helper, and the runner starts all of it again', await gone(below) && await until(async () => replaced(facts(), crashed) && await listening(port), 60_000) &&
    liveBackground(ws)?.runner.pid === crashing.record.runner.pid && /the start exited with [1-9]\d*; restart 1 of 3 /.test(logText(ws)), logText(ws).slice(-600));
  await until(() => logText(ws).split('; restart 1 of 3 ').at(-1).includes('[runner] dashboard ready'), 60_000);
  const afterCrash = tree(ws);
  r = await run('stop', ...at);
  check('adapter: stop after a restart ends everything', r.status === 0 && await gone(afterCrash.rows) && !fs.existsSync(backgroundFile(ws)) && !await listening(port), r);

  // Records of dead processes: one whose pid now belongs to another process (this one), one of a supervisor.
  const me = processSnapshot().get(process.pid);
  write(backgroundFile(ws), JSON.stringify({ ...crashing.record, runner: { ...me, birth: 'an earlier process' } }));
  write(path.join(ws, '.dodd/run/status.json'), JSON.stringify({ schema: 'dodd.supervisor.status/1', supervisor: { pid: process.pid, controlPort: port }, updatedAt: new Date().toISOString(), roles: { web: { kind: 'web', state: 'ready', pid: process.pid, port } } }));
  write(path.join(ws, '.dodd/run/control-token'), 'fixture');
  s = await status(...at);
  check('after a crash status says not running, stale records included', s.code === 3 && s.state === 'stopped' && s.components.length === 0, s);
  for (const name of ['background.json', 'status.json', 'control-token']) fs.rmSync(path.join(ws, '.dodd/run', name));

  write(path.join(ws, 'mode'), 'fail');
  r = await run('start', '-d', ...at);
  check('a start that fails returns its code and its own last lines', r.status === 3 && /the fixture build is missing/.test(r.output) && !/fixture dashboard up/.test(r.output) && !fs.existsSync(backgroundFile(ws)), r);
  write(path.join(ws, 'mode'), 'hang');
  const late = run('start', '-d', '--timeout', '15', ...at);
  await until(() => /helper up/.test(logText(ws)));
  const hung = tree(ws);
  r = await late;
  check('a start that does not answer in time fails and leaves nothing running', r.status === 1 && /no answer on .* within 15 s/.test(r.output) && hung.rows.length >= 4 && await gone(hung.rows) && !fs.existsSync(backgroundFile(ws)), { ...r, rows: hung?.rows.length });

  fs.rmSync(path.join(ws, 'mode'));
  const foreground = run('start', ...at);
  await until(() => listening(port));
  r = await run('start', '-d', ...at);
  check('the updater does not take a foreground start for a background one', await selects(CORE, ws, port) === false);
  check('a background start beside a foreground one starts nothing', r.status === 0 && /already runs/.test(r.output) && !fs.existsSync(backgroundFile(ws)), r);
  s = await status(...at);
  check('status works for a foreground start', s.code === 0 && s.mode === 'foreground' && !part(s, 'runner'), s);
  r = await run('stop', ...at);
  check('stop still ends a foreground start', r.status === 0 && (await foreground).status === 0 && !await listening(port), r);

  // An end (Ctrl+C, a timeout) before the runner has written its claim, and in the moment it does: then the
  // strategy's own stop finds nothing to end. (A fast runner can be there first: `had` says so.)
  for (const [when, claimed] of [['before the claim exists', false], ['while the claim is written', true]]) {
    let mine = [], had = null;
    const old = processSnapshot(); // not of this start, such as the test's own console host
    const code = await startBackground({ ws, port, strategy: 'adapter/fixture-launch', env, timeoutS: 0, command: argv(CORE, ws, ['start', ...at]), stop: async () => {
      had = !!backgroundRecord(ws);
      const rows = processSnapshot();
      const below = (all) => [...all.values()].filter((x) => x.pid !== process.pid && chainTo(x.pid, process.pid, all));
      mine = below(rows);
      if (claimed) { await until(() => backgroundRecord(ws)); mine.push(...below(processSnapshot())); }
      return 0;
    } });
    const now = processSnapshot(), left = mine.filter((x) => sameProcess(x, now.get(x.pid)) && !sameProcess(x, old.get(x.pid)));
    const later = await until(() => backgroundRecord(ws), 6000);
    check(`an end ${when} leaves nothing running`, code === 1 && mine.length > 0 && !left.length && !later && !await listening(port), { code, had, mine, left, later });
  }

  // The start brings up its launcher after it was asked to end, and ends itself. macOS and Linux then give the
  // launcher another parent, so its parent no longer says whose it is. (Windows has no such request.)
  if (process.platform !== 'win32') {
    const late = path.join(tmp, 'late-start.mjs'), ready = path.join(tmp, 'late-ready'), started = path.join(tmp, 'late-pid');
    write(late, `import fs from 'node:fs'; import { spawn } from 'node:child_process';
      process.on('SIGTERM', () => { fs.writeFileSync(${JSON.stringify(started)}, String(spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' }).pid)); process.exit(1); });
      setInterval(() => {}, 1000); fs.writeFileSync(${JSON.stringify(ready)}, '');`);
    const start = [ws, String(port), 'adapter/fixture-launch', late];
    const direct = async (ask) => {
      const runner = spawn(process.execPath, [path.join(CORE, 'ops/scripts/lib/background-runner.mjs')], { cwd: ws, env: { ...env, DODD_RUNNER_START: JSON.stringify(start) }, detached: true, stdio: 'ignore' });
      const over = new Promise((resolve) => runner.once('exit', () => resolve(true)));
      await until(() => fs.existsSync(ready));
      ask(runner);
      if (!await Promise.race([over, sleep(20_000, false, { ref: false })])) { process.kill(-runner.pid, 'SIGKILL'); throw new Error('the background process did not end within 20 s'); }
    };
    for (const [who, end] of [
      ['the start command', () => startBackground({ ws, port, strategy: start[2], env, timeoutS: 0, command: [late], stop: () => until(() => fs.existsSync(ready)) })],
      ['the background process, asked directly', () => direct((runner) => runner.kill('SIGTERM'))],
      ['the background process, asked together with its start', () => direct((runner) => process.kill(-runner.pid, 'SIGTERM'))],
    ]) {
      for (const file of [ready, started]) fs.rmSync(file, { force: true });
      await end();
      const pid = Number(fs.readFileSync(started, 'utf8')), row = processSnapshot().get(pid);
      if (row) process.kill(pid, 'SIGKILL');
      check(`${who} also ends what was started after the request to end`, pid > 1 && !row && !fs.existsSync(backgroundFile(ws)), row);
    }
  }

  // What cannot be written is said, and never with the log of an earlier start.
  const broken = make('unwritable workspace');
  write(path.join(broken, '.dodd/logs/dodd-2026-01-01.log'), '2026-01-01T10:00:00.000Z [runner] background start: port 1, strategy standard, runner pid 1, node 1\n2026-01-01T10:00:01.000Z an earlier start\n');
  write(path.join(broken, '.dodd/run'), 'a file');
  r = await dodd(CORE, broken, ['start', '-d', ...at]);
  check('a run folder that cannot be written is named', r.status === 1 && /cannot write in .*run/.test(r.output) && !/an earlier start/.test(r.output), r);
  fs.rmSync(path.join(broken, '.dodd/run'));
  fs.rmSync(path.join(broken, '.dodd/logs'), { recursive: true });
  write(path.join(broken, '.dodd/logs'), 'a file');
  r = await dodd(CORE, broken, ['start', '-d', ...at]);
  check('a log folder that cannot be made is named', r.status === 1 && /cannot make its log folder .*logs/.test(r.output) && !fs.existsSync(backgroundFile(broken)), r);

  // This workspace's dashboard under an adapter, with an answer that takes longer than the question waits.
  const slow = http.createServer((req, res) => setTimeout(() => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ schema: 'dodd.health/1', roles: { web: { pid: process.pid } } })); }, 7000)).listen(port, '127.0.0.1');
  await new Promise((resolve) => slow.once('listening', resolve));
  const said = [], tell = (line) => said.push(line);
  const code = await alreadyRunning(ws, port, { say: tell, warn: tell });
  check('a dashboard that answers late is not called another program', code === 2 && /did not answer in time/.test(said.join()) && !/used by another program/.test(said.join()), said);
  r = await run('status', ...at);
  check('status says that it cannot tell when nothing answers in time', r.status === 3 && /Cannot tell/.test(r.output) && !/does not run|another program is/.test(r.output), r);
  slow.closeAllConnections();
  await new Promise((resolve) => slow.close(resolve));

  const foreign = http.createServer((req, res) => { res.statusCode = 404; res.end('not here'); }).listen(port, '127.0.0.1');
  await new Promise((resolve) => foreign.once('listening', resolve));
  for (const extra of [['-d'], []]) {
    r = await run('start', ...extra, ...at);
    check(`another program on the port gets its own message${extra.length ? ' (background)' : ''}`, r.status === 2 && /used by another program/.test(r.output) && !/already runs/.test(r.output), r);
  }
  r = await run('status', ...at);
  check('status names another program on the port and is not running', r.status === 3 && /used by another program/.test(r.output), r);
  // `dodd open`, and with it the end of `dodd setup`, says the same and opens nothing.
  const plain = path.join(tmp, 'plain workspace');
  write(path.join(plain, 'dodd.config.yaml'), 'instance:\n  name: fixture\n  kind: personal\n');
  r = await dodd(CORE, plain, ['open', ...at], { env: { DODD_NO_BROWSER: '' } });
  check('open names another program on the port and the way out', r.status === 2 && /used by another program/.test(r.output) && /dodd start --port/.test(r.output) && !/unverified/.test(r.output), r);
  foreign.close();
  {
    const at2 = await freePort();
    const mcp = http.createServer((req, res) => { res.statusCode = req.url === '/health' ? 200 : 404; res.end(JSON.stringify({ ok: true, service: 'dodd-mcp', workspace: tmp, pid: process.pid })); }).listen(at2, '127.0.0.1');
    await new Promise((resolve) => mcp.once('listening', resolve));
    const start = await run('start', '--port', String(at2)), seen = await run('status', '--port', String(at2));
    check('a Dodd MCP server on the port is named, with the settings for another one', start.status === 2 && /serves a Dodd MCP server/.test(start.output) && /DODD_DASHBOARD_PORT/.test(start.output) && !/another program/.test(start.output) && /serves a Dodd MCP server/.test(seen.output), [start, seen]);
    mcp.closeAllConnections();
    await new Promise((resolve) => mcp.close(resolve));
  }
}

const count = (ws, text) => logText(ws).split(text).length - 1;
/** Wait until the runner has seen its `n`th dashboard: before that, an end is the start command's business. */
const readyTimes = (ws, n) => until(() => count(ws, '[runner] dashboard ready') >= n, 60_000);
/** The start that runs the launcher `pid`, and everything below it. Not the runner's own console host (Windows). */
function startedBy({ rows }, pid) {
  const byPid = new Map(rows.map((r) => [r.pid, r])), start = byPid.get(pid).ppid;
  return rows.filter((r) => chainTo(r.pid, start, byPid));
}

async function crash() {
  const make = (name) => {
    const ws = path.join(tmp, name);
    for (const dir of ['content', '.dodd']) fs.mkdirSync(path.join(ws, dir), { recursive: true });
    write(path.join(ws, 'dodd.config.yaml'), 'instance:\n  name: fixture\n  kind: personal\nlaunch:\n  strategy: fixture-launch\nmoduleRoots:\n  - modules\n');
    write(path.join(ws, 'modules/fixture-launch/dodd.module.yaml'), 'name: fixture-launch\nlaunchAdapter:\n  version: 1\n  entry: adapter.mjs\n');
    write(path.join(ws, 'modules/fixture-launch/dashboard.mjs'), dashboardFixture);
    write(path.join(ws, 'modules/fixture-launch/adapter.mjs'), adapterFixture);
    workspaces.push(ws);
    const at = ['--port', ''];
    return { ws, at, run: (args, more) => dodd(CORE, ws, [...args, ...at], { env: more }),
      launcher: () => Number(fs.readFileSync(path.join(ws, '.dodd/fixture-owner'), 'utf8')), facts: () => readJson(path.join(ws, '.dodd/fixture-dashboard.json')) };
  };
  const a = make('crashing workspace'), b = make('neighbour workspace');
  for (const w of [a, b]) { w.port = await freePort(); w.at[1] = String(w.port); }
  const waits = (list) => ({ DODD_RUNNER_RESTART_WAITS_MS: list });
  /** The runner alone, around a start that ends by itself with 1 after `ms`; its log once it has ended. */
  const alone = async (w, ms) => {
    const script = path.join(tmp, 'ending-start.mjs');
    write(script, 'setTimeout(() => process.exit(1), Number(process.argv[2]));');
    const runner = spawn(process.execPath, [path.join(CORE, 'ops/scripts/lib/background-runner.mjs')], { cwd: w.ws, detached: true, stdio: 'ignore',
      env: { ...env, ...waits('100'), DODD_RUNNER_START: JSON.stringify([w.ws, String(w.port), 'adapter/fixture-launch', script, String(ms)]) } });
    const over = await Promise.race([new Promise((resolve) => runner.once('exit', () => resolve(true))), sleep(30_000, false, { ref: false })]);
    if (!over) await until(() => !liveBackground(w.ws), 30_000);
    return logText(w.ws);
  };
  const c = make('lone runner workspace');
  c.port = await freePort();
  let log = await alone(c, 200);
  check('a start that never came up is not restarted', /background start is over/.test(log) && !/; restart /.test(log), log);
  const stranger = spawn(process.execPath, [path.join(c.ws, 'modules/fixture-launch/dashboard.mjs')], { cwd: c.ws, env: { ...env, DODD_HOME: c.ws, FIXTURE_PORT: String(c.port) }, stdio: 'ignore', windowsHide: true });
  try {
    await until(() => listening(c.port));
    log = await alone(c, 5000);
    check('a dashboard that is not under the runner is not taken for its start', !/dashboard ready|; restart /.test(log), log);
  } finally { stranger.kill('SIGKILL'); }
  let r = await b.run(['start', '-d']);
  check('crash: the neighbour runs', r.status === 0, r);
  await readyTimes(b.ws, 1);
  // Its runner and what its start runs; not a process list the runner happens to be reading just then.
  const all = tree(b.ws), neighbour = { rows: [all.record.runner, ...startedBy(all, b.launcher())] };
  const untouched = () => { const now = processSnapshot(); return neighbour.rows.every((x) => sameProcess(x, now.get(x.pid))); };

  r = await a.run(['start', '-d'], waits('2000,300'));
  check('crash: a background start, and its runner has seen it by the time it says so', r.status === 0 && backgroundRecord(a.ws)?.ready === true && await readyTimes(a.ws, 1), `${r.output}\n${logText(a.ws)}`);
  const runner = liveBackground(a.ws).runner.pid;
  /** Kill the launcher by its id, after checking that it is this workspace's: its dashboard and helper are left behind. */
  const kill = () => {
    const up = tree(a.ws), pid = a.launcher();
    assert.ok(up?.rows.some((x) => x.pid === pid), 'the process to kill is under the runner of this workspace');
    process.kill(pid, 'SIGKILL');
    return startedBy(up, pid);
  };
  for (const n of [1, 2]) {
    const from = Date.now(), old = kill(), oldDashboard = a.facts().pid;
    const back = await readyTimes(a.ws, n + 1);
    const ms = Date.now() - from, up = await listening(a.port), cleared = await gone(old), now = processSnapshot();
    check(`crash ${n}: back within a minute, with the same runner and nothing left of the old one`,
      back && ms < 60_000 && up && cleared && a.facts().pid !== oldDashboard && liveBackground(a.ws).runner.pid === runner,
      { ms, back, up, left: old.filter((x) => sameProcess(x, now.get(x.pid))), oldDashboard, killed: old, log: logText(a.ws) });
  }
  r = await a.run(['status']);
  check('crash: status counts the restarts', r.status === 0 && /restarts after a crash: 2/.test(r.output), r);
  const last = kill();
  check('crash 3: after the limit Dodd stays off', await until(() => !liveBackground(a.ws), 30_000) && await gone(last) && !await listening(a.port), logText(a.ws));
  r = await a.run(['status']);
  check('crash: status says why it stays off', r.status === 3 && /crashed again after 2 restarts/.test(r.output) && /Dodd stays off/.test(r.output), r);
  await sleep(1500);
  check('crash: nothing starts after that, and the neighbour was never touched', !await listening(a.port) && untouched() && await listening(b.port));

  r = await a.run(['start', '-d'], waits('60000'));
  check('a new start clears the note', r.status === 0 && !endedNote(a.ws) && await readyTimes(a.ws, 4), r);
  let left = kill();
  await until(() => /restart 1 of 1 in 60 s/.test(logText(a.ws)));
  r = await a.run(['status']);
  check('status says that a restart is coming', r.status === 3 && /restart 1 of 1 is under way/.test(r.output), r);
  r = await dodd(CORE, a.ws, ['stop', '--port', String(await freePort())]);
  check('dodd stop for another port names the waiting start and fails', r.status === 2 && r.output.includes(`dodd stop --port ${a.port}`) && !!liveBackground(a.ws), r);
  r = await a.run(['stop']);
  check('dodd stop before the restart ends it, and nothing starts', r.status === 0 && !liveBackground(a.ws) && await gone(left) && !await listening(a.port) && !endedNote(a.ws), `${r.output}\n${logText(a.ws)}`);

  // An update or rollback owns the dashboard: wait for it, go on when it is gone, end when it takes over.
  const updates = path.join(a.ws, '.dodd/updates');
  const sleeper = () => spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', windowsHide: true });
  const journal = (pid) => ({ schema: 'dodd.update-txn/1', id: 't1', state: 'switching', from: { lock: { present: false }, repos: [] }, to: null, pid, root: null });
  const orphans = async (rows) => {
    for (const row of rows) if (sameProcess(row, processSnapshot().get(row.pid))) process.kill(row.pid, 'SIGKILL');
  };
  let seen = 4;
  for (const [what, file, body] of [
    ['an updater that prepares', path.join(updates, 'status.json'), (pid) => ({ state: 'preparing', pid, at: new Date().toISOString() })],
    ['an open transaction', path.join(updates, 'txn/t1/journal.json'), journal],
  ]) {
    r = await a.run(['start', '-d'], waits('300'));
    assert.ok(r.status === 0 && await readyTimes(a.ws, ++seen), r.output);
    const updater = sleeper(), starts = count(a.ws, 'adapter start, mode');
    write(file, JSON.stringify(body(updater.pid)));
    left = kill();
    await until(() => /is at work; waiting for it/.test(logText(a.ws).split(' background start: ').at(-1)));
    await sleep(1500);
    check(`no restart during ${what}, and the updater still finds a background start`, !!liveBackground(a.ws) && count(a.ws, 'adapter start, mode') === starts && await selects(CORE, a.ws, a.port) === true, logText(a.ws).slice(-800));
    updater.kill('SIGKILL');
    check(`after ${what} is gone, Dodd comes back`, await readyTimes(a.ws, ++seen) && await listening(a.port) && await gone(left), logText(a.ws).slice(-1200));
    fs.rmSync(updates, { recursive: true, force: true });
    r = await a.run(['stop']);
    assert.equal(r.status, 0, r.output);
  }
  r = await a.run(['start', '-d'], waits('300'));
  assert.ok(r.status === 0 && await readyTimes(a.ws, ++seen), r.output);
  const updater = sleeper(), starts = count(a.ws, 'adapter start, mode');
  write(path.join(updates, 'status.json'), JSON.stringify({ state: 'upgrading', pid: updater.pid, at: new Date().toISOString() }));
  left = kill();
  check('an update that has taken the start over ends the runner, with a note', await until(() => !liveBackground(a.ws), 30_000) && count(a.ws, 'adapter start, mode') === starts && /an update or restart is at work/.test(endedNote(a.ws)?.why), logText(a.ws).slice(-800));
  updater.kill('SIGKILL');
  fs.rmSync(updates, { recursive: true, force: true });
  await orphans(left); // Linux and macOS; on Windows they ended with their parent
  await until(async () => !await listening(a.port));
  write(path.join(a.ws, '.dodd/run/background-ended.json'), '{');
  r = await a.run(['status']);
  check('status names a note it cannot read', r.status === 3 && /note why a background start gave up, cannot be read/.test(r.output), r);

  // A run that was stable starts the count again; a reason that cannot be written still ends the start.
  r = await a.run(['start', '-d'], { ...waits('300'), DODD_RUNNER_STABLE_MS: '1' });
  assert.ok(r.status === 0 && await readyTimes(a.ws, ++seen), r.output);
  left = kill();
  assert.ok(await readyTimes(a.ws, ++seen), logText(a.ws));
  left = kill();
  check('a stable run starts the count again: one restart allowed, two crashes survived', await readyTimes(a.ws, ++seen) && await listening(a.port), logText(a.ws).slice(-1200));
  r = await a.run(['stop']);
  assert.equal(r.status, 0, r.output);
  r = await a.run(['start', '-d'], waits('300'));
  assert.ok(r.status === 0 && await readyTimes(a.ws, ++seen), r.output);
  left = kill();
  assert.ok(await readyTimes(a.ws, ++seen), logText(a.ws));
  fs.mkdirSync(path.join(a.ws, '.dodd/run/background-ended.json'));
  left = kill();
  check('a reason that cannot be written is logged, and the start still ends', await until(() => !liveBackground(a.ws), 30_000) && !fs.existsSync(backgroundFile(a.ws)) &&
    /could not be written for dodd status/.test(logText(a.ws)) && /Dodd stays off; the background start is over/.test(logText(a.ws).split('\n').slice(-4).join('\n')), logText(a.ws).slice(-800));
  fs.rmSync(path.join(a.ws, '.dodd/run/background-ended.json'), { recursive: true });
  await orphans(left);
  await until(async () => !await listening(a.port));

  // A runner younger than the updater's state was started by that updater: it waits, then restarts.
  const starter = sleeper();
  write(path.join(updates, 'status.json'), JSON.stringify({ state: 'starting', pid: starter.pid, at: new Date().toISOString() }));
  await sleep(50);
  r = await a.run(['start', '-d'], waits('300'));
  assert.ok(r.status === 0 && await readyTimes(a.ws, ++seen), r.output);
  left = kill();
  await until(() => /is at work; waiting for it/.test(logText(a.ws).split(' background start: ').at(-1)));
  r = await a.run(['status']);
  check('what the dead launcher left is ended while the runner waits, and status says what it waits for', await gone(left) && !!liveBackground(a.ws) && /started again after this: an update or restart is at work/.test(r.output), r);
  starter.kill('SIGKILL');
  check('a crash of what the updater itself started is restarted after it is done', await readyTimes(a.ws, ++seen) && await listening(a.port), logText(a.ws).slice(-1200));
  fs.rmSync(updates, { recursive: true, force: true });

  // The runner logs "dashboard ready" and then writes its claim: damaged in between, the claim would be whole again.
  assert.ok(await until(() => { const r = backgroundRecord(a.ws); return r?.ready && !r.restarting; }), 'the claim says that the restart is over');
  const claim = fs.readFileSync(backgroundFile(a.ws), 'utf8');
  fs.writeFileSync(backgroundFile(a.ws), '{');
  r = await a.run(['status']);
  check('a claim that cannot be read is named, and how Dodd was started is not guessed', /cannot be told/.test(r.output) && r.output.includes('background.json cannot be read') && !/Health: ok/.test(r.output), r);
  fs.writeFileSync(backgroundFile(a.ws), claim);

  fs.mkdirSync(stopFile(a.ws));
  r = await a.run(['stop']);
  check('a stop whose note cannot be written still stops', r.status === 0 && !liveBackground(a.ws) && !await listening(a.port) && !fs.readdirSync(path.dirname(stopFile(a.ws))).some((n) => n.endsWith('.tmp')), r);
  fs.rmSync(stopFile(a.ws), { recursive: true });

  // What a stop from outside `dodd stop` does (staging.mjs): tell first, then end, then wait for the runner.
  r = await a.run(['start', '-d'], waits('300'));
  assert.ok(r.status === 0 && await readyTimes(a.ws, ++seen), r.output);
  const asked = askBackgroundStop(a.ws, a.port);
  left = kill();
  check('a dashboard ended after telling the background start stays ended', asked?.noted === true && await runnerGone(a.ws, asked.record) && await gone(left) && !await listening(a.port), logText(a.ws).slice(-800));

  // A damaged claim names no runner: a stop from outside still stays a stop.
  r = await a.run(['start', '-d'], waits('300'));
  assert.ok(r.status === 0 && await readyTimes(a.ws, ++seen), r.output);
  const seenUp = tree(a.ws), launcher = a.launcher();
  assert.ok(seenUp.rows.some((x) => x.pid === launcher), 'the process to kill is under the runner of this workspace');
  fs.writeFileSync(backgroundFile(a.ws), '{');
  askBackgroundStop(a.ws, a.port);
  const count0 = count(a.ws, 'adapter start, mode');
  process.kill(launcher, 'SIGKILL');
  left = startedBy(seenUp, launcher);
  await gone(left);
  await sleep(3000);
  check('a stop with a damaged claim starts nothing again, and the runner takes the claim away', !await listening(a.port) && count(a.ws, 'adapter start, mode') === count0 && !fs.existsSync(backgroundFile(a.ws)), logText(a.ws).slice(-800));
  await orphans(left);

  r = await a.run(['start', '-d'], waits('300'));
  assert.ok(r.status === 0 && await readyTimes(a.ws, ++seen), r.output);
  fs.writeFileSync(backgroundFile(a.ws), '{');
  r = await a.run(['stop']);
  check('dodd stop with a damaged claim is sure once the runner has left', r.status === 0 && !fs.existsSync(backgroundFile(a.ws)) && !await listening(a.port), `${r.output}\n${logText(a.ws).slice(-800)}`);

  // A damaged claim while a restart is under way: nothing confirms the stop, so it does not end with 0.
  r = await a.run(['start', '-d'], waits('300'));
  assert.ok(r.status === 0 && await readyTimes(a.ws, ++seen), r.output);
  write(path.join(a.ws, 'mode'), 'hang');
  const hanging = count(a.ws, 'adapter start, mode hang');
  left = kill();
  await until(() => count(a.ws, 'adapter start, mode hang') > hanging);
  const intact = fs.readFileSync(backgroundFile(a.ws), 'utf8');
  fs.writeFileSync(backgroundFile(a.ws), '{');
  r = await a.run(['stop']);
  check('dodd stop with a damaged claim during a restart says that it could not make sure, and fails', r.status !== 0 && /could not make sure/.test(r.output), r);
  fs.writeFileSync(backgroundFile(a.ws), intact);
  r = await a.run(['stop']);
  assert.ok(r.status === 0 && !liveBackground(a.ws), r.output);
  fs.rmSync(path.join(a.ws, 'mode'));
  await orphans(left);

  // A restart that finds the port taken: the note says by what, as far as that is known.
  const foreignWorkspace = { '/api/health': { schema: 'dodd.health/1', roles: { web: { pid: process.pid } } }, '/api/workspace-config': { path: path.join(b.ws, 'dodd.config.yaml') } };
  for (const [holder, server] of [
    ['another program', () => net.createServer((socket) => socket.destroy())],
    ['something that did not answer in time', () => net.createServer((socket) => socket.on('error', () => {}))],
    ["another workspace's Dodd dashboard", () => http.createServer((req, res) => res.end(JSON.stringify(foreignWorkspace[req.url.split('?')[0]] ?? {})))],
  ]) {
    r = await a.run(['start', '-d'], waits('3000'));
    assert.ok(r.status === 0 && await readyTimes(a.ws, ++seen), r.output);
    left = kill();
    const squatter = server(), sockets = new Set();
    squatter.on('connection', (socket) => sockets.add(socket));
    await until(() => new Promise((resolve) => { squatter.once('error', () => resolve(false)); squatter.listen(a.port, '127.0.0.1', () => resolve(true)); }));
    check(`a port taken by ${holder} is what the note says`, await until(() => !liveBackground(a.ws), 60_000) && endedNote(a.ws)?.why.includes(`could not start: the port is taken by ${holder},`), logText(a.ws).slice(-800));
    for (const socket of sockets) socket.destroy();
    await new Promise((resolve) => squatter.close(resolve));
    await orphans(left);
  }

  // The runner itself gone: nothing restarts, and status says so.
  r = await a.run(['start', '-d']);
  assert.ok(r.status === 0 && await readyTimes(a.ws, ++seen), r.output);
  const rest = tree(a.ws).rows;
  process.kill(liveBackground(a.ws).runner.pid, 'SIGKILL');
  await until(() => !liveBackground(a.ws));
  if (await listening(a.port)) {
    r = await a.run(['status']);
    check('status says that a background start without its runner is not restarted', /runner +stopped/.test(r.output) && /a crash is not restarted/.test(r.output), r);
  }
  await endTree(rest[0], { seen: rest });
  await until(async () => !await listening(a.port));
  r = await a.run(['status']);
  check('status names the claim a runner left that is gone with its dashboard', r.status === 3 && /left its claim \(runner pid \d+/.test(r.output), r);
  await gone(rest);
  r = await b.run(['stop']);
  check('crash: the neighbour stops by itself, not restarted', r.status === 0 && await gone(neighbour.rows) && !fs.existsSync(backgroundFile(b.ws)) && !await listening(b.port), r);
}

async function stock() {
  // The stock launcher and its supervisor from a copy of the scripts; install steps and Next are stand-ins.
  const core = path.join(tmp, 'fixture core');
  for (const dir of ['ops/scripts', 'packages/core-lib/src', 'packages/lessons/src']) fs.cpSync(path.join(CORE, dir), path.join(core, dir), { recursive: true });
  for (const f of ['stop-running.mjs', 'stop-running.ps1']) write(path.join(core, 'apps/control-plane', f), fs.readFileSync(path.join(CORE, 'apps/control-plane', f), 'utf8'));
  write(path.join(core, 'package.json'), '{"type":"module","name":"fixture","version":"0.50.1","packageManager":"pnpm@9.15.0"}');
  write(path.join(core, 'ops/scripts/ensure-native.mjs'), '');
  write(path.join(core, 'ops/scripts/pack-services.mjs'), `export * from ${JSON.stringify(pathToFileURL(path.join(CORE, 'ops/scripts/pack-services.mjs')).href)};`);
  write(path.join(core, 'ops/scripts/lib/pnpm.mjs'), "export const capturePnpm = () => ({ status: 0, output: '9.15.0' }); export const runPnpm = () => 0;");
  write(path.join(core, 'apps/control-plane/node_modules/next/package.json'), '{"type":"module"}');
  write(path.join(core, 'apps/control-plane/node_modules/next/dist/bin/next'), dashboardFixture);
  const ws = path.join(tmp, 'stock workspace'), port = await freePort(), at = ['--port', String(port)];
  fs.mkdirSync(path.join(ws, 'content'), { recursive: true });
  workspaces.push(ws);
  const facts = () => readJson(path.join(ws, '.dodd/fixture-dashboard.json'));
  const run = (...args) => dodd(core, ws, args);

  // What `dodd open` and `dodd setup` start writes to a log of its own: named, not printed (not everything in it is masked).
  const openLog = path.join(ws, '.dodd/dashboard.log');
  write(openLog, '');
  let r = await run('logs');
  check('stock: an empty dashboard.log is no log', r.status === 1 && /No log yet/.test(r.output) && !r.output.includes(openLog), r);
  write(openLog, `FIXTURE_API_KEY=${envValue}\n`);
  r = await run('logs');
  check('stock: logs names the log of a dashboard that setup or open started', r.status === 1 && r.output.includes(`writes to ${openLog};`) && /dodd logs --component dashboard/.test(r.output) && !r.output.includes(envValue), r);

  r = await run('start', '-d', ...at);
  check('stock: a background start returns 0 once the dashboard answers', r.status === 0 && await listening(port), `${r.output}\n${logText(ws)}`);
  await readyTimes(ws, 1);
  const up = tree(ws), first = facts();
  check('stock: the supervised dashboard runs under the runner', up?.rows.some((x) => x.pid === first.pid));
  r = await run('start', ...at);
  check('stock: a second start says it runs and starts nothing', r.status === 0 && /already runs/.test(r.output) && !/\(pid/.test(r.output) && facts().pid === first.pid, r);
  await until(() => /fixture dashboard up/.test(logText(ws)));
  r = await run('logs', '--component', 'dashboard');
  check('stock: --component dashboard prints the role log', r.status === 0 && /fixture dashboard up/.test(r.output) && !r.output.includes(envValue), r);
  r = await run('logs', '--component', 'nope');
  check('stock: an unknown component lists the known ones', r.status === 2 && /Unknown component 'nope'. Components: dashboard, mcp, scheduler/.test(r.output), r);
  r = await run('logs', '--component', 'scheduler');
  check('stock: a component that never ran has no log', r.status === 1 && /No log for scheduler yet/.test(r.output), r);
  check('stock: no secret reaches the log', !logText(ws).includes(envValue) && !logText(ws).includes(tunnelToken.slice(20, 40)));

  r = await run('status', '--json', ...at);
  const s = JSON.parse(r.output), dashboard = s.components.find((c) => c.name === 'dashboard');
  check('stock: status comes from the supervisor', r.status === 0 && s.healthy && s.strategy === 'standard' && dashboard.pid === first.pid && dashboard.port === port && dashboard.uptimeMs > 0, s);

  process.kill(first.pid, 'SIGKILL');
  check('stock: the supervisor restarts a crashed dashboard and the runner stays', await until(async () => replaced(facts(), first.pid) && await listening(port)) && liveBackground(ws)?.runner.pid === up.record.runner.pid);
  // No restart by the updater in between: the runner has to have noted the supervisor's new dashboard itself.
  // (Only Linux and macOS can fail this: on Windows the new dashboard ends with its launcher.)
  await sleep(6000);
  const later = tree(ws), dashboardNow = facts().pid;
  const first_launcher = readJson(path.join(ws, '.dodd/run/dashboard-owner.json')).owner.pid;
  assert.ok(later.rows.some((x) => x.pid === first_launcher), 'the launcher to kill is under the runner of this workspace');
  process.kill(first_launcher, 'SIGKILL');
  check('stock: a killed launcher after a dashboard restart is back too', await readyTimes(ws, 2) && facts().pid !== dashboardNow && await listening(port) &&
    await gone(startedBy(later, first_launcher)) && liveBackground(ws)?.runner.pid === up.record.runner.pid, logText(ws).slice(-2500));

  const old = tree(ws);
  check('stock: the updater knows a background start', await selects(core, ws, port) === true);
  r = await restartOnly(core, ws, port);
  check('stock: a restart from the dashboard keeps a background start in the background', r.status === 0 && r.state === 'restarted' && await listening(port) && await gone(old.rows) &&
    tree(ws)?.rows.some((x) => x.pid === facts().pid), { ...r, log: logText(ws).slice(-1500) });

  const launcher = readJson(path.join(ws, '.dodd/run/dashboard-owner.json')).owner.pid;
  await readyTimes(ws, 3);
  const crashed = tree(ws);
  assert.ok(crashed.rows.some((x) => x.pid === launcher), 'the launcher to kill is under the runner of this workspace');
  const was = facts().pid, from = Date.now();
  process.kill(launcher, 'SIGKILL');
  check('stock: a killed launcher is back within a minute, and its roles do not stay behind', await readyTimes(ws, 4) && Date.now() - from < 60_000 && facts().pid !== was && await listening(port) &&
    await gone(startedBy(crashed, launcher)),`${Date.now() - from} ms\n${logText(ws).slice(-2500)}`);

  const before = tree(ws);
  r = await run('stop', ...at);
  check('stock: stop ends everything', r.status === 0 && await gone([...up.rows, ...before.rows]) && !fs.existsSync(backgroundFile(ws)) && !await listening(port), r);
  r = await run('logs', '--lines', '1');
  check('stock: logs of the last background start name the other log too', r.status === 0 && /last background start/.test(r.output) && r.output.includes(openLog), r);
}

try {
  if (!only || only === 'unit') { await unit(); await faults(); }
  if (!only || only === 'crash') await crash();
  if (!only || only === 'adapter') await adapter();
  if (!only || only === 'stock') await stock();
  console.log(`background-start selftest: ${passed}/${passed} passed (${process.platform}/${process.arch})`);
} finally {
  // Whatever a failed check left: only trees whose runner this run's own workspaces name.
  for (const ws of workspaces) {
    const left = liveBackground(ws);
    if (left) await endTree(left.runner);
  }
}
