// node trial/windows-buttons.mjs <folder with the built files of 0.67.0> : only for a throwaway Windows machine.
// Installs 0.66.3 as a user does, presses Restart, updates to the built files the way the button starts the updater (through WMI, so without this
// process's environment), presses Restart again, and looks each time whether the scheduler and the MCP server run.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

if (!process.env.GITHUB_ACTIONS) { console.error('only on a throwaway machine'); process.exit(2); }
const from = path.resolve(process.argv[2]), ORG = path.join(os.homedir(), 'dodd'), WS = path.join(ORG, 'dodd'), LINK = path.join(ORG, 'dodd-core'), URL_ = 'http://127.0.0.1:38472';
const STATUS = path.join(WS, '.dodd', 'updates', 'status.json');
for (const f of fs.readdirSync(from)) if (f.endsWith('.sha256') && !fs.existsSync(path.join(from, 'SHA256SUMS'))) fs.copyFileSync(path.join(from, f), path.join(from, 'SHA256SUMS'));
const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(DODD|GITHUB|GH_|ACTIONS|RUNNER|CI$)/i.test(k)));
let failed = 0;
const say = (ok, what, more = '') => { if (!ok) failed++; console.log(`${ok ? 'ok    ' : 'FAILED'} ${what}${more ? `: ${more}` : ''}`); };

function run(cmd, args, env = {}) {
  const log = path.join(os.tmpdir(), `out-${Date.now()}.txt`), fd = fs.openSync(log, 'w');
  const r = spawnSync(cmd, args, { env: { ...clean, ...env }, stdio: ['ignore', fd, fd], windowsHide: true, timeout: 600_000, shell: cmd === 'npx' });
  fs.closeSync(fd);
  const out = fs.readFileSync(log, 'utf8');
  console.log(`$ ${cmd} ${args.join(' ')}\n${out.trim().split('\n').slice(-12).join('\n')}\n[exit ${r.status}]`);
  return { code: r.status, out };
}
const dodd = (args, env) => run(process.execPath, [path.join(LINK, 'ops', 'scripts', 'dodd.mjs'), ...args, '--ws', WS], env);
const health = async () => { try { return await (await fetch(`${URL_}/api/health`, { signal: AbortSignal.timeout(5000) })).json(); } catch { return null; } };
const parts = (h) => h ? `${h.version}, scheduler ${h.roles?.scheduler?.state} (here: ${h.roles?.scheduler?.dispatchingHere}), MCP ${h.roles?.mcp?.state}, web pid ${h.roles?.web?.pid}` : 'no answer';
const bothOn = (h) => h?.roles?.scheduler?.ready === true && h?.roles?.mcp?.state === 'ready';
const status = () => { try { return JSON.parse(fs.readFileSync(STATUS, 'utf8')); } catch { return {}; } };

/** Waits up to `s` seconds for the version with both parts on; says what was there in the end. */
async function expectOn(what, version, { on = true, s = 90, not = null } = {}) {
  let h = null;
  for (let i = 0; i < s; i++) { h = await health(); if (h?.version === version && h.roles?.web?.pid !== not && (!on || bothOn(h))) break; await sleep(1000); }
  if (!on) { await sleep(20_000); h = await health(); }
  say(h?.version === version && h.roles?.web?.pid !== not && bothOn(h) === on, what, parts(h));
  return h;
}
/** Waits until the updater has written an end to its status. */
async function ended(attempt) {
  for (let i = 0; i < 300; i++) { const s = status(); if (s.attempt !== attempt && !['starting', 'preparing', 'stopping', 'upgrading', 'rolling-back'].includes(s.state)) return s; if (s.attempt === attempt && !['starting', 'preparing', 'stopping', 'upgrading', 'rolling-back'].includes(s.state)) return s; await sleep(1000); }
  return status();
}
async function restartButton(what, version, opts) {
  const before = (await health())?.roles?.web?.pid;
  const r = await fetch(`${URL_}/api/install/update`, { method: 'POST', headers: { 'content-type': 'application/json', origin: URL_, 'sec-fetch-site': 'same-origin' }, body: JSON.stringify({ restartOnly: true }) });
  console.log(`POST restartOnly: ${r.status} ${(await r.text()).slice(0, 300)}`);
  const s = await ended(null);
  console.log(`status.json: ${JSON.stringify(s).slice(0, 400)}`);
  return expectOn(what, version, { ...opts, not: before });
}

run('npx', ['--yes', '@dodd-zone/dodd@0.2.1', '--org', ORG, 'setup', '--yes', '--packs', 'none', '--sync', 'none', '--no-git', '--no-start']);
dodd(['start', '--background', '--timeout', '240']);
await expectOn('0.66.3 after dodd start', '0.66.3');
await restartButton('0.66.3 after Restart by the button', '0.66.3');

// Update now: the button's own check asks GitHub, which has no 0.67.0 yet. So the same line as in the route of 0.66.3, with --from added.
{
  const before = (await health())?.roles?.web?.pid, core = fs.realpathSync.native(LINK), copy = path.join(os.tmpdir(), `dodd-update-${Date.now()}.mjs`), attempt = `${Date.now()}-${process.pid}`;
  fs.copyFileSync(path.join(core, 'ops', 'scripts', 'update.mjs'), copy);
  fs.mkdirSync(path.dirname(STATUS), { recursive: true });
  fs.writeFileSync(STATUS, JSON.stringify({ state: 'starting', attempt, at: new Date().toISOString() }));
  const q = (s) => s.replace(/'/g, "''"), line = [process.execPath, copy, '--ws', WS, '--core', core, '--port', '38472', '--attempt-id', attempt, '--from', from].map((a) => (/^--/.test(a) || /^\d+$/.test(a) ? a : `"${a}"`)).join(' ');
  const ps = path.join(os.tmpdir(), 'launch.ps1');
  fs.writeFileSync(ps, `$r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = '${q(line)}'; CurrentDirectory = '${q(os.tmpdir())}' }; $r.ReturnValue`);
  run('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ps]);
  const s = await ended(attempt);
  say(s.state === 'updated', 'the update from 0.66.3 to 0.67.0, started as the button does', JSON.stringify(s).slice(0, 400));
  await expectOn('0.67.0 after the update by the button', '0.67.0', { not: before });
}
await restartButton('0.67.0 after Restart by the button', '0.67.0');
await restartButton('0.67.0 after a second Restart', '0.67.0');

// Switched off in one window only.
dodd(['stop']);
dodd(['start', '--background', '--timeout', '240'], { DODD_SCHEDULER: '0', DODD_MCP_HTTP: '0' });
await expectOn('both switched off for one start', '0.67.0', { on: false, s: 60 });
{
  const before = (await health())?.roles?.web?.pid;
  await fetch(`${URL_}/api/install/update`, { method: 'POST', headers: { 'content-type': 'application/json', origin: URL_, 'sec-fetch-site': 'same-origin' }, body: JSON.stringify({ restartOnly: true }) });
  await ended(null); await sleep(25_000);
  const h = await health();
  console.log(`for information: after Restart with the switches set in one window only: ${parts(h)}${h?.roles?.web?.pid === before ? ' (NOT restarted)' : ''}`);
}
dodd(['stop']);
console.log(failed ? `${failed} FAILED` : 'ALL OK');
process.exit(failed ? 1 : 0);
