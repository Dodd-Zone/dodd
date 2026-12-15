#!/usr/bin/env node
// Self-test for lib/doctor-dashboard.mjs, doctor's "Dashboard" check: a staging
// copy probes the staging port (not prod's 38472, which serves another workspace),
// and prod keeps probing 38472. A stub fetch stands in for the dashboards.
//
//   node ops/scripts/doctor-dashboard.selftest.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { checkDashboard, checkSchedulerHealth, dashboardPort, selectedDashboardPort } from './lib/doctor-dashboard.mjs';
import { MARKER, PROD_PORT, SERVING_FILE, STAGING_PORT } from './lib/staging.mjs';
import { buildHealthReport } from '../../packages/core-lib/src/service-health.mjs';

let passed = 0;
let failed = 0;
const check = (name, cond, detail = '') => {
  if (cond) passed++;
  else {
    failed++;
    console.log(`FAIL ${name}${detail ? `\n     ${detail}` : ''}`);
  }
};

const root = path.join(os.tmpdir(), 'doctor-dashboard-selftest');
const prodWs = path.join(root, 'dodd');
const stagingWs = path.join(root, 'dev', 'dodd');

/** A fetch that answers on the given ports for the given workspaces; anything else refuses. */
const stubFetch = (servers) => {
  const calls = [];
  const fn = async (url) => {
    calls.push(url);
    const port = Number(new URL(url).port);
    const ws = servers[port];
    if (!ws) throw new TypeError('fetch failed (ECONNREFUSED)');
    return { ok: true, status: 200, json: async () => ({ path: path.join(ws, 'dodd.config.yaml') }) };
  };
  fn.calls = calls;
  return fn;
};

// The ports come from the constants, never the numbers.
check('staging role probes STAGING_PORT', dashboardPort('staging') === STAGING_PORT);
check('prod role probes PROD_PORT', dashboardPort('prod') === PROD_PORT);
check('dev role probes PROD_PORT (unchanged)', dashboardPort('dev') === PROD_PORT);

// 1. A staging copy, prod's dashboard on 38472 (another workspace), the copy's on the staging port: ok.
{
  const f = stubFetch({ [PROD_PORT]: prodWs, [STAGING_PORT]: stagingWs });
  const r = await checkDashboard({ port: dashboardPort('staging'), ws: stagingWs, fetch: f, staging: true });
  check('staging copy served on the staging port: ok', r.result === 'ok', JSON.stringify(r));
  check('staging copy: probed only the staging port', f.calls.length === 1 && f.calls[0].includes(`:${STAGING_PORT}/`), f.calls.join(', '));
  check('staging copy: ok names the staging port', r.detail === `http://localhost:${STAGING_PORT}`, r.detail);
}

// 1b. A staging copy refreshed for another port: doctor probes that port, not 38473.
{
  const copy = path.join(root, 'port-copy');
  fs.mkdirSync(path.join(copy, '.dodd'), { recursive: true });
  fs.writeFileSync(path.join(copy, MARKER), JSON.stringify({ from: prodWs, refreshedAt: 'x', port: 39011 }));
  check('staging copy: the port is the markers', dashboardPort('staging', copy) === 39011, String(dashboardPort('staging', copy)));
  const f = stubFetch({ [PROD_PORT]: prodWs, 39011: copy });
  const r = await checkDashboard({ port: dashboardPort('staging', copy), ws: copy, fetch: f, staging: true });
  check('staging copy on another port: ok, not a false FAIL', r.result === 'ok' && r.detail === 'http://localhost:39011', JSON.stringify(r));
  fs.writeFileSync(path.join(copy, SERVING_FILE), JSON.stringify({ pid: process.pid, port: 39012 }));
  check('a live serving record wins over the marker', dashboardPort('staging', copy) === 39012);
  fs.writeFileSync(path.join(copy, SERVING_FILE), JSON.stringify({ pid: 2 ** 22 + 1, port: 39012 }));
  check('a stale serving record is ignored', dashboardPort('staging', copy) === 39011);
  check('no marker: the default staging port', dashboardPort('staging', path.join(root, 'nothing')) === STAGING_PORT);
}

// 2. A staging copy with nothing on the staging port (prod still up on 38472): skip, not FAIL.
{
  const f = stubFetch({ [PROD_PORT]: prodWs });
  const r = await checkDashboard({ port: dashboardPort('staging'), ws: stagingWs, fetch: f, staging: true });
  check('staging copy, nothing on the staging port: skip', r.result === 'skip', JSON.stringify(r));
  check('staging skip line names the staging port', r.detail.includes(String(STAGING_PORT)), r.detail);
}

// 3. Prod, unchanged: probes 38472; its own workspace is ok, another one fails, none is a skip.
{
  const f = stubFetch({ [PROD_PORT]: prodWs, [STAGING_PORT]: stagingWs });
  const r = await checkDashboard({ port: dashboardPort('prod'), ws: prodWs, fetch: f });
  check('prod served on 38472: ok', r.result === 'ok' && r.detail === `http://localhost:${PROD_PORT}`, JSON.stringify(r));
  check('prod: probed only the prod port', f.calls.length === 1 && f.calls[0] === `http://127.0.0.1:${PROD_PORT}/api/workspace-config`, f.calls.join(', '));
}
{
  const r = await checkDashboard({ port: dashboardPort('prod'), ws: prodWs, fetch: stubFetch({ [PROD_PORT]: stagingWs }) });
  check('prod, 38472 serves another workspace: fail', r.result === 'fail' && r.detail === `it serves ${stagingWs}, not this workspace`, JSON.stringify(r));
}
{
  const r = await checkDashboard({ port: dashboardPort('prod'), ws: prodWs, fetch: stubFetch({}) });
  check('prod, nothing running: skip with the old line', r.result === 'skip' && r.detail === 'not running (start.bat)', JSON.stringify(r));
}
{
  const bad = async () => ({ ok: false, status: 500, json: async () => null });
  const r = await checkDashboard({ port: PROD_PORT, ws: prodWs, fetch: bad });
  check('prod, http error: fail', r.result === 'fail' && r.detail === 'http 500 from /api/workspace-config', JSON.stringify(r));
}
{
  const cfgErr = async () => ({ ok: true, status: 200, json: async () => ({ path: path.join(prodWs, 'dodd.config.yaml'), error: 'bad yaml' }) });
  const r = await checkDashboard({ port: PROD_PORT, ws: prodWs, fetch: cfgErr });
  check('prod, config error: fail', r.result === 'fail' && r.detail === 'config error: bad yaml', JSON.stringify(r));
}

// The 'scheduler' row reads /api/health (dodd.health/1).
{
  const answer = (status, body) => async (url) => {
    if (!url.endsWith('/api/health')) throw new TypeError('unexpected url');
    return { ok: status < 400, status, json: async () => body };
  };
  const health = (mode, scheduler) => ({ schema: 'dodd.health/1', mode, roles: { web: {}, mcp: {}, scheduler } });
  const supervised = (lease) => buildHealthReport({
    self: { pid: 10, uptimeMs: 1 },
    supervisor: { roles: { scheduler: { kind: 'scheduler', state: 'ready', pid: 30 } } },
    lease,
  });
  const cases = [
    ['owner: ok', answer(200, health('embedded', { state: 'owner', pid: 10, lease: { ownerPid: 10 } })), 'ok', /dispatching in the dashboard \(pid 10\)/],
    ['standby behind a live owner: ok', answer(200, health('embedded', { state: 'standby', live: true, pid: 20, lease: { ownerPid: 20 } })), 'ok', /another scheduler \(pid 20\)/],
    ['standby with no live owner: warn', answer(200, health('embedded', { state: 'standby', live: false, reason: 'unreadable', message: 'scheduler lease unavailable (unreadable)' })), 'warn', /nobody dispatches/],
    ['refused (no node:sqlite): warn', answer(200, health('embedded', { state: 'refused', reason: 'sqlite-unavailable', message: 'no node:sqlite' })), 'warn', /refused: no node:sqlite/],
    ['disabled: info', answer(200, health('embedded', { state: 'disabled' })), 'info', /DODD_SCHEDULER=0/],
    ['supervised ready: ok', answer(200, health('supervised', { state: 'ready', pid: 30, lease: { ownerPid: 30 } })), 'ok', /supervised, ready, pid 30/],
    ['supervised standby behind a live owner: ok', answer(200, supervised({ state: 'held', ownerLive: true, ownerPid: 20 })), 'ok', /lease owner pid 20/],
    ['supervised standby with no live owner: warn', answer(200, supervised({ state: 'free', ownerLive: false })), 'warn', /nobody dispatches.*free/],
    ['supervised standby behind unreadable lease: warn', answer(200, supervised({ state: 'unreadable', ownerLive: false })), 'warn', /nobody dispatches.*unreadable/],
    ['supervised refused: warn', answer(200, health('supervised', { state: 'refused', refused: 'scheduler-already-owned' })), 'warn', /scheduler-already-owned/],
    ['older core without /api/health: skip', answer(404, null), 'skip', /no \/api\/health/],
    ['not a health answer: warn', answer(200, { hello: 1 }), 'warn', /unexpected/],
    ['no answer: skip', async () => { throw new TypeError('ECONNREFUSED'); }, 'skip', /did not answer/],
  ];
  for (const [name, fetch, result, detail] of cases) {
    const r = await checkSchedulerHealth({ port: PROD_PORT, fetch });
    check(`scheduler row, ${name}`, r.result === result && detail.test(r.detail), JSON.stringify(r));
  }
}

// A second install on another port: --port (else DODD_DASHBOARD_PORT) is probed instead of 38472.
{
  check('--port selects the probe port for a prod workspace', dashboardPort('prod', prodWs, 39472) === 39472);
  check('--port wins for a staging copy too', dashboardPort('staging', stagingWs, 39472) === 39472);
  check('no selection keeps the role default', dashboardPort('prod', prodWs, undefined) === PROD_PORT);
  const sel = (argv, env = {}) => selectedDashboardPort(argv, env);
  check('nothing selected', sel([]) === undefined);
  check('--port <n>', sel(['--ws', 'x', '--port', '39472']) === 39472);
  check('--port=<n>', sel(['--port=39473']) === 39473);
  check('DODD_DASHBOARD_PORT', sel([], { DODD_DASHBOARD_PORT: '39474' }) === 39474);
  check('--port beats DODD_DASHBOARD_PORT', sel(['--port', '39472'], { DODD_DASHBOARD_PORT: '39474' }) === 39472);
  check('an empty DODD_DASHBOARD_PORT is not a selection', sel([], { DODD_DASHBOARD_PORT: '' }) === undefined);
  check('a staging copy ignores an inherited DODD_DASHBOARD_PORT', selectedDashboardPort([], { DODD_DASHBOARD_PORT: '38472' }, 'staging') === undefined);
  check('a staging copy still honours --port', selectedDashboardPort(['--port', '39472'], { DODD_DASHBOARD_PORT: '38472' }, 'staging') === 39472);
  for (const bad of [['--port'], ['--port', 'abc'], ['--port', '0'], ['--port', '70000'], ['--port', '1', '--port', '2']]) {
    let threw = false;
    try { sel(bad); } catch { threw = true; }
    check(`rejects ${bad.join(' ')}`, threw);
  }
  const f = stubFetch({ [PROD_PORT]: prodWs, 39472: stagingWs });
  const r = await checkDashboard({ port: dashboardPort('prod', stagingWs, 39472), ws: stagingWs, fetch: f });
  check('the second install is ok on its own port', r.result === 'ok' && f.calls.length === 1 && !f.calls[0].includes(String(PROD_PORT)), JSON.stringify(r));
}

// End to end: doctor itself, run with --port against a stub dashboard on an ephemeral port
// (never 38472: nothing here is probed on the standard ports).
{
  const core = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'doctor-port-ws-'));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'doctor-port-home-'));
  const server = http.createServer((req, res) => {
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ path: path.join(ws, 'dodd.config.yaml') }));
  });
  try {
    fs.cpSync(path.join(core, 'templates', 'workspace'), ws, { recursive: true });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const env = { ...process.env, DODD_NO_BROWSER: '1' };
    delete env.DODD_HOME;
    delete env.JARVIS_HOME;
    delete env.DODD_DASHBOARD_PORT;
    const out = await new Promise((resolve) => {
      const child = spawn(process.execPath, [path.join(core, 'ops', 'scripts', 'doctor.mjs'), '--ws', ws, '--quick', '--json', '--home', home, '--port', String(server.address().port)], { env, windowsHide: true });
      let text = '';
      child.stdout.on('data', (d) => { text += d; });
      child.stderr.on('data', (d) => { text += d; });
      child.on('close', () => resolve(text));
    });
    const row = JSON.parse(out).rows.find((r) => r.section === 'Dashboard' && r.check === 'running');
    check('doctor --port finds the install on its own port', row?.result === 'ok', JSON.stringify(row));
  } finally {
    server.close();
    fs.rmSync(ws, { recursive: true, force: true });
    fs.rmSync(home, { recursive: true, force: true });
  }
}

console.log(`doctor-dashboard selftest: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
