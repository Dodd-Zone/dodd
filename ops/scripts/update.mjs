#!/usr/bin/env node
// One-click update: stop the dashboard, upgrade the core and packs to their newest
// releases (upgrade.mjs --yes), start the dashboard again. Update now on System > Versions and updates (/system?tab=versions)
// runs it; so can a person.
//
//   node ops/scripts/update.mjs --ws <workspace> [--core <core>] [--port 38472]
//   --only <pack id>: update that pack alone (upgrade.mjs --only); the dashboard still restarts
//   node ops/scripts/update.mjs --check --ws <workspace> [...]   # the plan and what blocks it, as JSON; changes nothing
//   node ops/scripts/update.mjs --restart-only --ws <workspace> [...]   # stop and start the dashboard, nothing else
//   --from <folder>: release artifacts downloaded by hand (offline; upgrade.mjs --from)
//   --stop-mcp: when the only blockers are Dodd MCP servers (each open Claude session
//   runs one from the core, idle or not), stop them and go on. Those sessions lose the
//   Dodd tools until they are restarted. Anything else still blocks.
//   In the versions layout (the plan says layout "versions"; versions.mjs adopt), Dodd MCP
//   servers never block and are never stopped: each keeps the release folder it started
//   from, and the new release goes into its own folder. Only the dashboard restarts.
//
// Self-contained on purpose (Node's built-ins only): the dashboard copies this file
// to the temp folder and starts it outside its own process tree, because stopping
// the dashboard ends that tree, and the upgrade rewrites the core and its
// node_modules while this runs.
//
// Order, and what it promises:
// 1. preflight, before anything stops: the plan (upgrade.mjs --check --json) and
//    the processes that hold the checkouts other than the dashboard itself (open
//    Claude sessions run the Dodd MCP server from the core). Anything blocking:
//    status "blocked" with the list, and nothing is stopped; with --stop-mcp, Dodd
//    MCP servers are stopped first when they are all that blocks. Short agent-hook jobs
//    (the Stop-hook verify) are waited for, up to about 20 seconds, when nothing else blocks.
// 2. prepare the update transaction (upgrade.mjs --phase prepare) while the dashboard runs:
//    installs, the smoke test and the new core's check of the planned packs. A failure
//    stops here, with nothing stopped (status "failed").
// 3. stop the dashboard (stop-running.ps1 on Windows, stop-running.mjs on macOS and Linux,
//    -Port <port>), then --phase commit: the switch, automatic migrations only (one that
//    needs a yes waits on System > Versions and updates), the new core's check. A failure there has rolled
//    back (status "rolled-back", or "rollback-incomplete" when a migrated file changed since).
// 4. let the selected adapter prepare the build, then start the dashboard via that adapter
//    or the workspace restart script. When the new release does not build or listen in
//    time (V4), or does not show a page then (lib/page-check.mjs): status "rolling-back",
//    --phase rollback, and the previous release is built, started again and asked the same. Then --phase finalize records the commit.
//    Every phase runs from the from-core's real folder (--owner-pid holds the update lock).
// Each step is written to <workspace>/.dodd/updates/status.json, which the Install
// tab reads when the dashboard is back, and to a log beside it. The outcome is also
// printed (dodd update): the state, from -> to, the core folder, the log and how to
// roll back. On Windows the dashboard restarts in a minimised window that closes when
// the dashboard stops (DODD_CONSOLE=1 skips start.bat's cmd /k). A dashboard that ran as a background start
// (`dodd start --background`) comes back as one, on every system and with every launch strategy.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** On Windows git, node and the like come from PATH, never from the current folder: as in core-lib's program-paths.mjs. */
if (process.platform === 'win32') process.env.NoDefaultCurrentDirectoryInExePath ??= 'dodd';

// Self-contained twin of lib/no-background-compile.mjs, which says why: without V8's background compile threads
// this command always ends. It starts itself again in place, before anything has run.
const V8_OPTIONS = ['--no-concurrent-recompilation', '--no-concurrent-sparkplug'];
if (process.platform !== 'win32' && process.execve && !V8_OPTIONS.every((o) => process.execArgv.includes(o))) {
  try { process.execve(process.execPath, [process.execPath, ...process.execArgv, ...V8_OPTIONS, ...process.argv.slice(1)]); }
  catch { /* refused by the system: Node 26.1 and newer go on without the options; Node 24 and 26.0 end here, before anything has run */ }
}

const argv = process.argv.slice(2);
// Only from inside a core: the copy in the temp folder is never asked for help.
if (argv.includes('--help') || argv.includes('-h')) { console.log((await import('./lib/command-options.mjs')).commandHelp('update')); process.exit(0); }
const flag = (n) => argv.includes(n);
const opt = (n) => {
  const i = argv.indexOf(n);
  return i >= 0 ? argv[i + 1] : undefined;
};
// --allow-stopped <pack id> (repeatable) passes through to upgrade.mjs: the owner's consent to keep a pack no release fits installed and held.
const allowStopped = argv.flatMap((a, i) => (a === '--allow-stopped' && argv[i + 1] !== undefined ? ['--allow-stopped', argv[i + 1]] : []));
// --from <folder> passes through to upgrade.mjs's plan and prepare: downloaded release artifacts, offline.
const fromArgs = opt('--from') ? ['--from', path.resolve(opt('--from'))] : [];
// --only <pack id> passes through to upgrade.mjs's plan and prepare. Without an id it must not mean "everything".
if (flag('--only') && !/^[^-]/.test(opt('--only') ?? '')) {
  console.error('update: --only needs a pack id');
  process.exit(2);
}
const onlyArgs = flag('--only') ? ['--only', opt('--only')] : [];
const WS = opt('--ws') ? path.resolve(opt('--ws')) : null;
let CORE = path.resolve(opt('--core') || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..'));
// Self-contained twin of launch-port.mjs: this coordinator is copied outside core.
const portArgs = argv.filter(a => a === '--port' || a.startsWith('--port='));
const rawPort = portArgs.length ? (portArgs[0].startsWith('--port=') ? portArgs[0].slice(7) : opt('--port')) : process.env.DODD_DASHBOARD_PORT ?? '38472';
const PORT = Number(rawPort);
if (portArgs.length > 1 || !/^\d+$/.test(rawPort) || !Number.isInteger(PORT) || PORT < 1 || PORT > 65535) {
  console.error('invalid-port'); process.exit(2);
}
let launchAdapter = opt('--launch-adapter');
let workspaceStrategy;
const adapterArgs = verb => [path.join(CORE, 'ops/scripts/adapter-action.mjs'), verb, launchAdapter ?? '', WS, CORE, String(PORT)];
if (!WS || !fs.existsSync(path.join(WS, 'content'))) {
  console.error('update: --ws <workspace> is required');
  process.exit(2);
}
const win = process.platform === 'win32';
const dir = path.join(WS, '.dodd', 'updates');
// A full or read-only disk: the update goes on or rolls back without its log, and its last lines say why it is short.
let lostWrites = null;
const best = (write) => { try { return write(); } catch (e) { lostWrites ??= e.code ?? e.message; return null; } };
if (!flag('--check')) best(() => fs.mkdirSync(dir, { recursive: true }));
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const attempt = opt('--attempt-id') || `${stamp}-${process.pid}`;
const startedAt = new Date().toISOString();
let statusSequence = 0;
const logFile = path.join(dir, `${stamp}.log`);
// The restarted dashboard's own output (start.bat or start.sh, an adapter's start), one file per attempt:
// <stamp>-restart-<n>.log, and <stamp>-restart-previous-<n>.log for the start after a rollback. On Windows the
// attempt's cmd holds its file open (no sharing) as long as that dashboard runs, so this process writes only
// before the spawn and never touches a file an earlier attempt holds. A failed start names the last one.
let restartLabel = 'restart';
let restartLog = null;
// The dashboard this run stops was a background start (read just before the stop).
let inBackground = false;
// This process's start identity, written beside its number so that a later process with the number is not it.
let birth = null;
const KEEP_RESTART_LOGS = 10;
// How long one attempt waits for the port (default 30 s). DODD_UPDATE_START_WAIT_MS is for tests only.
const START_WAIT_MS = Number(process.env.DODD_UPDATE_START_WAIT_MS) > 0 ? Number(process.env.DODD_UPDATE_START_WAIT_MS) : 30000;
const startWait = `${Math.round(START_WAIT_MS / 1000)} seconds`;
/** Keep the newest restart logs; one still held by a running dashboard stays (its delete fails). */
function pruneRestartLogs() {
  const logs = fs.readdirSync(dir).filter((n) => /-restart(?:-previous)?(?:-\d+)?\.log$/.test(n)).sort().reverse();
  for (const n of logs.slice(KEEP_RESTART_LOGS)) { try { fs.rmSync(path.join(dir, n)); } catch { /* in use: kept */ } }
}
// The shared masker, from the core and read before anything moves: this file may stand alone in the temp folder. A core
// that has none is still updated, with its log as it was.
const { maskSecrets } = await import(pathToFileURL(path.join(CORE, 'packages', 'core-lib', 'src', 'mask-secrets.mjs')).href).catch(() => ({}));
const hidden = (s) => (maskSecrets && typeof s === 'string' ? maskSecrets(s, () => '<redacted>', { ids: true }) : s);
/** For JSON.stringify: the texts of a record that quote another program. */
const quoted = (key, value) => (key === 'error' || key === 'unfinalized' ? hidden(value) : value);
const lines = [];
const log = (text = '') => {
  const s = hidden(text);
  lines.push(s);
  if (!flag('--check')) best(() => fs.appendFileSync(logFile, s + '\n'));
};
/** A line for the log and for the person who ran `dodd update` (stdout is ignored when the dashboard starts it). */
const say = (s = '') => {
  log(s);
  if (!flag('--check')) console.log(hidden(s));
};
// Ctrl+C or a closed terminal must not leave a half-made switch and a stopped dashboard. It ends the step that runs
// (on Windows the step goes on, it has no window), never this process: before the switch the update stops there,
// after it the step counts as failed, so the previous release comes back and the dashboard starts again.
let signal = null;
if (!flag('--check')) for (const name of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(name, () => { signal ??= name; });
/** "interrupted (SIGINT)", or null. A signal that came while a step ran is delivered only once this process waits. */
const interrupted = async () => { await sleep(20); return signal && `interrupted (${signal})`; };
// The commands `dodd` takes for this dashboard: the port only when it is not the default.
const portHint = PORT === 38472 ? '' : ` --port ${PORT}`;

function status(state, extra = {}) {
  if (flag('--check')) return;
  const body = { schema: 1, source: 'updater', pid: process.pid, birth, attempt, startedAt, state, at: new Date().toISOString(), log: logFile, port: PORT, ...extra };
  // Self-contained twin of core-lib's atomic write: this script is copied out of
  // the checkout before it rewrites that checkout and its dependencies.
  const write = (file) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    const fd = fs.openSync(tmp, 'wx');
    try {
      try { fs.writeFileSync(fd, JSON.stringify(body, quoted, 2) + '\n'); fs.fsyncSync(fd); }
      finally { fs.closeSync(fd); }
      for (let retry = 0; ; retry++) {
        try { fs.renameSync(tmp, file); break; }
        catch (e) {
          if (!['EPERM', 'EBUSY', 'EACCES'].includes(e.code) || retry >= 8) throw e;
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25 * (retry + 1));
        }
      }
    } finally { fs.rmSync(tmp, { force: true }); }
  };
  best(() => write(path.join(dir, 'history', `${stamp}-${process.pid}-${++statusSequence}.json`)));
  best(() => write(path.join(dir, 'status.json')));
}

function run(cmd, args, opts = {}) {
  // 64 MB: at Node's own limit of 1 MB a talkative upgrade would be stopped in the middle.
  const r = spawnSync(cmd, args, { encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024, ...opts });
  const output = `${r.stdout || ''}${r.stderr || ''}`;
  return { status: r.status ?? 1, output, stdout: r.stdout, stderr: r.stderr, error: r.error?.message };
}

/** The full path of Windows PowerShell, as in core-lib's program-paths.mjs. */
const windowsPowerShell = () =>
  path.win32.join(process.env.SystemRoot || process.env.WINDIR || 'C:\\Windows', 'System32\\WindowsPowerShell\\v1.0\\powershell.exe');

function selectLaunchAdapter() {
  const args = adapterArgs('select');
  // Older checkouts can still use their workspace restart script.
  if (!launchAdapter && !fs.existsSync(args[0])) return;
  const selection = run(process.execPath, args);
  if (selection.status !== 0) {
    const held = selection.status === 3 ? selection.stderr?.trim().split(/\r?\n/).at(-1) : null;
    throw new Error(held || 'Could not resolve the workspace launch adapter. Check launch.strategy and the installed module.');
  }
  const { core, adapter, strategy, conflictingPort, background, claimUnread } = JSON.parse(selection.stdout);
  if (claimUnread) say(`${claimUnread} cannot be read: whether Dodd runs in the background is not known, so it is started the usual way.`);
  if (conflictingPort) throw new Error(`Workspace has a live launcher on port ${conflictingPort}; requested port ${PORT}. Nothing was stopped. Retry with the workspace's active port.`);
  CORE = core;
  launchAdapter = adapter;
  workspaceStrategy = strategy;
  return background === true;
}


function plan() {
  const r = run(process.execPath, [path.join(CORE, 'ops', 'scripts', 'upgrade.mjs'), '--check', '--json', '--ws', WS, ...allowStopped, ...fromArgs, ...onlyArgs], { cwd: CORE });
  try {
    return JSON.parse(r.stdout ?? '');
  } catch {
    return { error: r.output.trim().split('\n').slice(-3).join(' ') || `upgrade.mjs --check exited ${r.status}` };
  }
}

// A Dodd MCP server: <checkout>/services/mcp/bin/dodd-mcp.mjs, started by a Claude session.
const MCP_SERVER = /[\\/]services[\\/]mcp[\\/]bin[\\/]dodd-mcp\.mjs/i;
// A short agent-hook job: the Stop-hook verify (`wt.mjs hook-stop` / `hook-verify`) and the Claude Code, Codex
// or Antigravity hook script that started it and waits for it. It ends some seconds after an agent's turn.
const HOOK_JOB = /[\\/](?:wt\.mjs["']*\s+["']*hook-(?:stop|verify)|verify-hook\.mjs|codex-hook\.mjs["']*\s+["']*verify|agy-hook\.mjs["']*\s+["']*stop)(?![\w.-])/i;
// How long to wait for hook jobs. The dashboard gives --check 60 seconds, the plan included, so --check looks again
// only in its first 40 seconds. DODD_UPDATE_HOOK_WAIT_MS is for tests only.
const HOOK_WAIT_MS = Number(process.env.DODD_UPDATE_HOOK_WAIT_MS) > 0 ? Number(process.env.DODD_UPDATE_HOOK_WAIT_MS) : 20000;

/** Fast Windows TCP listener lookup via netstat -ano (avoids loading NetTCPIP in PowerShell). */
function firstListenerPidWin(port) {
  const r = run('netstat.exe', ['-ano']);
  if (r.status !== 0) return null;
  let anyListening = false;
  let matched = 0;
  for (const line of r.output.split(/\r?\n/)) {
    const parts = line.trim().split(/\s+/);
    if (parts.length < 5 || parts[0] !== 'TCP' || (parts[2] !== '0.0.0.0:0' && parts[2] !== '[::]:0')) continue;
    const pid = Number(parts.at(-1));
    if (!Number.isInteger(pid) || pid <= 0) continue;
    anyListening = true;
    if (!matched) {
      const colon = parts[1].lastIndexOf(':');
      if (colon >= 0 && Number(parts[1].slice(colon + 1)) === port) matched = pid;
    }
  }
  return anyListening ? matched : null;
}

/** A PowerShell string literal. PowerShell takes the typographic quotes for an apostrophe too, so each one is doubled. */
const psQuote = (s) => `'${s.replace(/['\u2018-\u201b]/g, '$&$&')}'`;

/** Processes that hold the checkouts, other than the dashboard's own tree and this one: [{ pid, parent, name, cmd, mcp }]. */
function holders(dirs, marks = dirs) {
  if (!win) return [];
  const listenerPid = firstListenerPidWin(PORT);
  const ps = [
    `$dirs = @(${dirs.map(psQuote).join(', ')})`,
    '$all = @{}; Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,Name,CommandLine,CreationDate | ForEach-Object { $all[[int]$_.ProcessId] = $_ }',
    // This updater and the shells that started it.
    `$skip = @{}; $cur = $all[${process.pid}]; while ($cur -and -not $skip.ContainsKey([int]$cur.ProcessId)) { $skip[[int]$cur.ProcessId] = 1; $cur = $all[[int]$cur.ParentProcessId] }`,
    // The dashboard: the listener on the port and its launcher. The climb goes up through node/pnpm/cmd, but those
    // are also what an agent or a terminal that started the launcher looks like: what is excused is the tree under
    // the highest of them whose command line names a checkout, the workspace or start.bat (else the listener's).
    `$marks = @(${marks.map(psQuote).join(', ')}) + ${psQuote(WS)}`,
    "function Test-Launcher($p) { $c = ([string]$p.CommandLine).Replace('/', '\\'); $c -match '(^|[\\\\ \"])start\\.bat' -or @($marks | Where-Object { $c.IndexOf($_, [StringComparison]::OrdinalIgnoreCase) -ge 0 }).Count -gt 0 }",
    listenerPid !== null
      ? `$l = ${listenerPid ? `@{ OwningProcess = ${listenerPid} }` : '$null'}`
      : `$l = Get-NetTCPConnection -LocalPort ${PORT} -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1`,
    'if ($l) {',
    '  $top = $all[[int]$l.OwningProcess]; $root = $top',
    "  while ($top) { $p = $all[[int]$top.ParentProcessId]; if ($p -and $p.CreationDate -le $top.CreationDate -and @('node.exe','pnpm.exe','cmd.exe') -contains $p.Name) { $top = $p; if (Test-Launcher $p) { $root = $p } } else { break } }",
    // The walk has its own visited set: started by the dashboard, this updater's ancestors are in $skip already,
    // and their other children (a pack's service beside the dashboard) still belong to the launcher.
    '  $seen = @{}; $queue = New-Object System.Collections.Queue; if ($root) { $queue.Enqueue([int]$root.ProcessId) }',
    '  while ($queue.Count) { $id = $queue.Dequeue(); if ($seen.ContainsKey($id)) { continue }; $seen[$id] = 1; $skip[$id] = 1; $all.Values | Where-Object { [int]$_.ParentProcessId -eq $id } | ForEach-Object { $queue.Enqueue([int]$_.ProcessId) } }',
    '}',
    // The health widget pack is not a blocker: upgrade.mjs stops it before installing, and the dashboard starts it again.
    "$p = @($all.Values | Where-Object { $c = $_.CommandLine; -not $skip.ContainsKey([int]$_.ProcessId) -and $c -and $c -notlike '*dodd-health.ps1*' -and @($dirs | Where-Object { $c.IndexOf($_, [StringComparison]::OrdinalIgnoreCase) -ge 0 }).Count -gt 0 } | ForEach-Object { \"$($_.ProcessId)`t$($_.ParentProcessId)`t$($_.Name)`t$($_.CommandLine)\" })",
    "$p -join \"`n\"",
  ].join('\n');
  const file = path.join(os.tmpdir(), `dodd-update-check-${process.pid}.ps1`);
  try { fs.writeFileSync(file, `\ufeff${ps}`); } // Windows PowerShell reads a file without a BOM in the PC's own code page
  catch (e) {
    try { fs.rmSync(file, { force: true }); } catch { /* half a file on a full disk */ }
    unchecked(`the temp folder ${os.tmpdir()} can't be written (${e.code ?? e.message}), so what runs from Dodd's folders can't be looked up. Free some space, or point TEMP to a folder that can be written`);
  }
  try {
    const r = run(windowsPowerShell(), ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', file]);
    return r.output.trim().split(/\r?\n/).filter(Boolean).map((l) => {
      const [pid, parent, name, ...rest] = l.split('\t');
      const cmd = rest.join('\t');
      return { pid: Number(pid), parent: Number(parent), name, cmd, mcp: MCP_SERVER.test(cmd) };
    });
  } finally {
    fs.rmSync(file, { force: true });
  }
}
/** Without that look nothing may be stopped or replaced: the update (or its preview) ends here and says why. */
function unchecked(error) {
  if (flag('--check')) console.log(JSON.stringify({ plan: { ...p, error }, blockers: [], mcpServers: [], mcpOnly: false }, quoted, 2));
  else {
    status('failed', { error });
    say(`Not updated, the dashboard was not stopped: ${error}`);
  }
  process.exit(flag('--check') ? 0 : 1);
}
const describe = (h) => `${h.mcp ? 'Dodd MCP server of a Claude session, ' : ''}${h.name} (pid ${h.pid}): ${hidden(h.cmd).slice(0, 140)}`;

/** Stop the given Dodd MCP servers; returns the pids still running. */
function stopMcp(list) {
  for (const h of list) {
    try {
      process.kill(h.pid);
      log(`stopped the Dodd MCP server pid ${h.pid}`);
    } catch (e) {
      log(`could not stop pid ${h.pid}: ${e.message}`);
    }
  }
  return list.filter((h) => {
    try {
      process.kill(h.pid, 0);
      return true;
    } catch {
      return false;
    }
  }).map((h) => h.pid);
}

const listening = (port) =>
  new Promise((resolve) => {
    const s = net.createConnection({ host: '127.0.0.1', port });
    s.once('connect', () => {
      s.destroy();
      resolve(true);
    });
    s.once('error', () => resolve(false));
  });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// A production dashboard passes NODE_ENV=production to the updater. The
// maintenance install needs the full toolchain, including tsx for adapters.
const installEnv = { ...process.env };
if (installEnv.NODE_ENV === 'production') delete installEnv.NODE_ENV;

function runPackServices(subcmd) {
  const script = path.join(CORE, 'ops', 'scripts', 'pack-services.mjs');
  if (!fs.existsSync(script)) return { ok: true };
  const args = [script, subcmd, '--ws', WS, ...(subcmd === 'stop' ? [] : ['--core', CORE, '--port', String(PORT)])];
  const r = run(process.execPath, args, { cwd: CORE });
  if (r.output.trim()) log(`pack-services ${subcmd}: ${r.output.trim()}`);
  return r.status === 0 ? { ok: true } : { ok: false, why: `pack-services ${subcmd} exited ${r.status}` };
}

function stopDashboard() {
  if (launchAdapter) {
    const r = run(process.execPath, adapterArgs('stop'));
    return r.status === 0 ? { ok: true } : { ok: false, why: 'launch adapter refused stop' };
  }
  const stopMjs = path.join(CORE, 'apps', 'control-plane', 'stop-running.mjs');
  if (!win || fs.existsSync(stopMjs)) {
    // The standalone coordinator need not inherit a workspace environment.
    const r = run(process.execPath, [stopMjs, '--port', String(PORT), '--ws', WS]);
    log(r.output.trim());
    runPackServices('stop');
    return r.status === 0 ? { ok: true } : { ok: false, why: `stop-running.mjs exited ${r.status}` };
  }
  const r = run(windowsPowerShell(), ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(CORE, 'apps', 'control-plane', 'stop-running.ps1'), '-Port', String(PORT), '-Ws', WS]);
  log(r.output.trim());
  runPackServices('stop');
  return r.status === 0 ? { ok: true } : { ok: false, why: `stop-running.ps1 exited ${r.status}` };
}

/** How a start begins to fetch the file. An older version says the first; a later one keeps to these words, because the updater before it looks for them. */
const FETCHES = /^(?:better-sqlite3 cannot load|Fetching the SQLite file)/;
/** SQLite's program file in the start whose output is in `file`: "fetching", why it failed, or null. ensure-native.mjs says these lines. */
function nativeFetch(file) {
  let said;
  // A background start that failed gives the last lines of its log: two blanks and the time before each.
  try { said = fs.readFileSync(file, 'utf8').split(/\r?\n/).map((l) => l.replace(/^ {2}\d{4}-\S+Z /, '')).filter((l) => l.startsWith('[ensure-native] ')).map((l) => l.slice('[ensure-native] '.length)); } catch { return null; }
  const end = said.findIndex((l) => l.startsWith('better-sqlite3 still does not load'));
  // The last failure and, after more than one try, the line that it gave up. A download that crashed names no reason.
  // Looked for first: those last lines of a background start may begin after the line of FETCHES.
  if (end >= 0) return { failed: said.slice(0, end).filter((l) => !FETCHES.test(l) && !/^(trying |detached )/.test(l)).slice(-2).join(' ') || 'better-sqlite3 still does not load.' };
  return said.some((l) => FETCHES.test(l)) && !said.some((l) => l.startsWith('better-sqlite3 is ready')) ? 'fetching' : null;
}

const noNative = (why) => `the dashboard can't start without SQLite's program file: ${why} The output is in ${restartLog}`;

async function startDashboard() {
  const restartEnv = { ...installEnv, DODD_HOME: WS, DODD_CORE: CORE, DODD_DASHBOARD_PORT: String(PORT), PORT: String(PORT) };
  const attempts = launchAdapter || inBackground ? 1 : 3;
  const prep = launchAdapter ? { ok: true } : runPackServices('prepare');
  if (!prep.ok) throw new Error(prep.why);
  const bat = path.join(WS, win ? 'start.bat' : 'start.sh');
  // Staging dispatches through its marker, and deliberately rejects stock argv.
  const restartArgs = workspaceStrategy === 'staging' ? [] : ['--port', String(PORT)];
  if (!launchAdapter && !inBackground && !fs.existsSync(bat)) throw new Error(`no ${bat}: start the dashboard by hand${win ? '' : ' (copy start.sh from templates/workspace)'}`);
  for (let attempt = 1; attempt <= attempts; attempt++) {
    if (attempt > 1) {
      log(`dashboard did not listen on port ${PORT} within ${startWait}; retrying (${attempt}/${attempts})...`);
      const stopped = stopDashboard();
      if (!stopped.ok) throw new Error(stopped.why);
      for (let i = 0; i < 20 && (await listening(PORT)); i++) await sleep(250);
    }
    // Detached from this process: start.bat installs and runs next dev. Its output (prerequisites, ownership
    // refusals, ensure-native, the dashboard) goes to the restart log, so a failed start leaves its reason.
    // On Windows it runs in a minimised window that closes with the dashboard: DODD_CONSOLE=1 tells start.bat
    // not to reopen itself under cmd /k, which kept an empty window open after every update. Only the
    // short-lived START broker is hidden. The log is named relative to the workspace (the cwd), so no
    // workspace path goes through cmd's parsing; ^ keeps the redirection from the broker for the inner cmd.
    const restartLogName = `${stamp}-${restartLabel}-${attempt}.log`;
    restartLog = path.join(dir, restartLogName);
    best(() => fs.writeFileSync(restartLog, `--- ${restartLabel} attempt ${attempt}/${attempts}, ${new Date().toISOString()}\n`));
    if (inBackground) {
      // It returns once the dashboard answers (three minutes at most), and has ended what it started when that
      // fails: no second attempt.
      const fd = best(() => fs.openSync(restartLog, 'a')) ?? 'ignore';
      const r = run(process.execPath, [path.join(CORE, 'ops', 'scripts', 'dodd.mjs'), 'start', '--background', '--timeout', String(Math.ceil(START_WAIT_MS * 6 / 1000)),
        '--ws', WS, '--core', CORE, ...restartArgs], { cwd: WS, env: launchAdapter ? installEnv : restartEnv, stdio: ['ignore', fd, fd] });
      if (fd !== 'ignore') fs.closeSync(fd);
      const why = r.status !== 0 && nativeFetch(restartLog)?.failed;
      if (why) throw new Error(noNative(why));
      if (r.status !== 0) throw new Error(`dodd start --background ended with ${r.status}${r.error ? ` (${r.error})` : ''}; its output is in ${restartLog}`);
      log('started the dashboard in the background');
      const svc = launchAdapter ? { ok: true } : runPackServices('start');
      if (!svc.ok) throw new Error(svc.why);
      return;
    }
    const out = win && !launchAdapter ? null : best(() => fs.openSync(restartLog, 'a')) ?? 'ignore';
    const child = launchAdapter
      ? spawn(process.execPath, adapterArgs('start'), { cwd: WS, detached: true, stdio: ['ignore', out, out], windowsHide: true })
      : win
      ? spawn('cmd.exe', ['/d', '/c', 'start', '"Dodd dashboard"', '/min', 'cmd.exe', '/d', '/c', '.\\start.bat', ...restartArgs, `1^>^>".dodd\\updates\\${restartLogName}"`, '2^>^&1'], { cwd: WS, env: { ...restartEnv, DODD_CONSOLE: '1' }, detached: true, stdio: 'ignore', windowsVerbatimArguments: true, windowsHide: true })
      : spawn(bat, restartArgs, { cwd: WS, env: restartEnv, detached: true, stdio: ['ignore', out, out] });
    if (typeof out === 'number') fs.closeSync(out);
    await new Promise((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject); });
    child.unref();
    const ended = () => !win && (child.exitCode !== null || child.signalCode !== null); // on Windows `start` ends at once
    log(launchAdapter ? `started ${launchAdapter}` : `started ${bat} (attempt ${attempt}/${attempts})`);
    // The time in which the start fetches SQLite's program file doesn't count: it takes up to two minutes, and a
    // second start beside it would only fetch it again. Without the file the start has ended, and another ends the same way.
    const fetchEnd = Date.now() + START_WAIT_MS * 5;
    let told = false;
    for (let i = 0; i < Math.ceil(START_WAIT_MS / 500); i++) {
      if (await listening(PORT)) {
        const svc = launchAdapter ? { ok: true } : runPackServices('start');
        if (!svc.ok) throw new Error(svc.why);
        return;
      }
      if (launchAdapter && (child.exitCode !== null || child.signalCode !== null)) {
        throw new Error(`launch adapter exited before the dashboard started (${child.exitCode ?? child.signalCode}); its output is in ${restartLog}`);
      }
      const native = nativeFetch(restartLog);
      if (native?.failed) throw new Error(noNative(native.failed));
      if (native && !ended() && Date.now() < fetchEnd) {
        if (!told) say("The start fetches SQLite's program file first (two minutes at most).");
        told = true;
        i = -1;
      }
      await sleep(500);
    }
  }
  throw new Error(`dashboard did not listen on port ${PORT} within ${startWait} (after ${attempts} attempts); the last attempt's startup output is in ${restartLog}`);
}


/** The error to show for a failed upgrade.mjs: its "Upgrade problem:" line, else its
 *  last two lines without Node's own warnings (a DeprecationWarning is not the cause), without the notes about
 *  what a program got or did not get ("[dodd] not handed to ...", settingsNotes in child-process.mjs) and without the "upgrade: " prefix. */
function upgradeError(output) {
  const lines = String(output).replace(/\r/g, '').trim().split('\n');
  const problem = lines.findLast((l) => l.startsWith('Upgrade problem: '));
  if (problem) return problem.slice('Upgrade problem: '.length);
  const own = lines.filter((l) => !/^\(node:\d+\) \[?\w*\]? ?\w*Warning:/.test(l) && !/^\(Use `node --trace-/.test(l) && !/^\[dodd\] (?:not )?handed to /.test(l));
  // ensure-native's reason is in this one line; the line before it would be the end of its advice.
  if (own.at(-1)?.startsWith('upgrade: ensure-native failed in ')) own.splice(0, own.length - 1);
  // upgrade.mjs's fail() prints "upgrade: <reason>".
  return own.slice(-2).map((l) => l.replace(/^upgrade: /, '')).join(' ');
}

/** What `dodd update` prints at the end: the state, from -> to, the core folder, the log and how to roll back. */
function outcome(r) {
  const real = (dir) => { try { return fs.realpathSync.native(dir); } catch { return dir; } };
  const head = {
    updated: 'Updated', restarted: `Restarted the dashboard on port ${PORT}`, 'rolled-back': 'Not updated: the update was rolled back',
    'rollback-incomplete': 'Not updated: the rollback did not finish', failed: flag('--restart-only') ? 'Restart failed' : 'Update failed',
  }[r.state] ?? r.state;
  const out = [`\n${head}${r.error ? `: ${r.error}` : '.'}`];
  if (r.what?.length && r.state !== 'restarted') out.push(`  ${r.state === 'updated' ? 'changed' : 'planned'}: ${r.what.join(', ')}`);
  const now = real(CORE);
  if (r.state === 'updated') out.push(`  core folder: ${now}${now !== FROM ? ` (was ${FROM})` : ''}`);
  if (r.unfinalized) out.push(`  not finalized: ${r.unfinalized}; with the dashboard running, finish it: ${recoverCommand()}`);
  if (r.state === 'updated' && r.codex) out.push('  Codex\'s settings no longer fit this version:', ...r.codex.map((row) => `  - ${row}`));
  if (r.state === 'updated' && r.rules) out.push(...r.rules.map((line) => `  ${line}`));
  out.push(`  log: ${logFile}`);
  if (lostWrites) out.push(`  ${dir} could not be written (${lostWrites}): free some space or make it writable. The log is not complete.`);
  if (restartLog) out.push(`  dashboard output: ${restartLog}`);
  if (r.state === 'updated') {
    out.push(p.layout === 'versions'
      ? `  roll back: dodd stop${portHint}, then dodd rollback --yes${portHint}, then dodd start${portHint}`
      : '  roll back: this core is a single checkout; see docs/maintenance.md, "Updating"');
  }
  return out.join('\n');
}

// ------------------------------------------------------------------ main

let p;
try {
  // Let the dashboard's request answer before checking the plan we will apply.
  if (!flag('--check')) await sleep(1500);
  // The Status page starts a standalone copy. Resolve through the installed core,
  // and keep its stable path so post-upgrade callbacks load the new release.
  selectLaunchAdapter();
  p = flag('--restart-only') ? { upToDate: true, core: {}, packs: [] } : plan();
  if (flag('--expected-plan') && p.planId !== opt('--expected-plan') && !p.error && !p.blockers?.length) {
    throw new Error('The upgrade plan changed after preflight. Run the update again to review the new plan.');
  }
} catch (error) {
  p = { error: error.message };
}
const dirs = [CORE, ...(p.packs ?? []).map((x) => x.dir)];
// The versions layout installs beside running code: Dodd MCP servers are not holders there.
const sideBySide = p.layout === 'versions';
// One pack alone replaces its folder and nothing else, so only a program in that folder is in the way. The core and
// the other packs still say which processes are the dashboard's own.
const replaced = flag('--only') ? (p.packs ?? []).filter((x) => x.target).map((x) => x.dir) : dirs;
const holdersNow = () => holders(replaced, dirs).filter((h) => !(sideBySide && h.mcp));
let waited = null;
/** Is this a short hook job, or a program one of them started (tsx starts an esbuild service from the core)? */
function ofHookJob(h, list) {
  for (const seen = new Set(); h && !seen.has(h.pid); h = list.find((x) => x.pid === h.parent)) {
    if (HOOK_JOB.test(h.cmd)) return true;
    seen.add(h.pid);
  }
  return false;
}
/** holdersNow, looked at again for a bounded time while everything that blocks is a short hook job. */
async function holdersAfterHooks() {
  const from = Date.now();
  let list = holdersNow();
  while (list.length && list.every((h) => ofHookJob(h, list)) && Date.now() - from < HOOK_WAIT_MS && !(flag('--check') && process.uptime() > 40)) {
    await sleep(1000);
    list = holdersNow();
    waited = `waited ${Math.round((Date.now() - from) / 1000)} s for agent hook jobs`;
  }
  return list;
}
// Only an update or restart that would go ahead waits: nothing to install never refuses.
const goes = flag('--restart-only') || !(p.error || p.upToDate);
let held = p.blockers?.length ? [] : goes ? await holdersAfterHooks() : holdersNow();
const block = held.map(describe);

if (flag('--check')) {
  // mcpOnly: everything that blocks is a Dodd MCP server, so --stop-mcp would get past it.
  console.log(JSON.stringify({ plan: p, blockers: block, mcpServers: held.filter((h) => h.mcp).map((h) => h.pid), mcpOnly: held.length > 0 && held.every((h) => h.mcp), ...(waited ? { waited } : {}) }, quoted, 2));
  process.exit(0);
}

log(`Dodd update ${stamp}: workspace ${WS}, core ${CORE}, port ${PORT}`);
try { pruneRestartLogs(); } catch { /* the logs folder is best effort */ }
console.log(`Dodd update: workspace ${WS}, port ${PORT}. Log: ${logFile}`);
for (const w of p.warnings ?? []) say(`warning: ${w}`);
if (waited) say(`This update ${waited}.`);
if (await interrupted()) {
  status('failed', { error: await interrupted() });
  say(`Not updated, nothing was stopped: ${await interrupted()}`);
  process.exit(1);
}
if (p.error) {
  status('failed', { error: p.error });
  say(`Not updated, nothing was stopped: no plan: ${p.error}`);
  process.exit(1);
}
if (p.blockers?.length) {
  const error = `Upgrade preflight found blockers:\n- ${p.blockers.join('\n- ')}`;
  status('failed', { error });
  say(`Not updated, nothing was stopped. ${error}`);
  process.exit(1);
}
const what = [p.core?.target ? `core ${p.core.current} -> ${p.core.target}` : null, ...(p.packs ?? []).filter((x) => x.target).map((x) => `${x.name} ${x.current} -> ${x.target}`)].filter(Boolean);
if (!flag('--restart-only') && !what.length) {
  status('up-to-date');
  const unchecked = (p.packs ?? []).filter((x) => x.fetchError).map((x) => `pack ${x.name} (${x.fetchError})`);
  say(unchecked.length ? `Nothing to install (core ${p.core?.current ?? 'unknown'}), the dashboard is left running. Whether there is a newer release is not known for ${unchecked.join(', ')}.`
    : `Up to date (core ${p.core?.current ?? 'unknown'}): nothing to do, the dashboard is left running.`);
  process.exit(0);
}
if (held.length && flag('--stop-mcp') && held.every((h) => h.mcp)) {
  try { selectLaunchAdapter(); }
  catch (error) { status('failed', { error: error.message }); say(`Not updated, nothing was stopped: ${error.message}`); process.exit(1); }
  log(`Stopping ${held.length} Dodd MCP server(s); their Claude sessions lose the Dodd tools until restarted.`);
  const left = stopMcp(held);
  await sleep(500);
  const before = waited;
  held = await holdersAfterHooks();
  if (waited !== before) say(`This update ${waited}.`);
  if (left.length) log(`still running: ${left.join(', ')}`);
}
if (held.length) {
  const still = held.map(describe);
  status('blocked', { blockers: still, what });
  say(`Not updating, nothing else was stopped. These hold the checkouts; close them first:\n${still.join('\n')}`);
  process.exit(3);
}

// The update transaction (contract 4.3): prepare while the dashboard runs, then stop, commit, start and
// finalize. Every phase runs from the from-core's real folder (D16): after the switch the core link names
// the new release, and a rollback must be run by the code that wrote the journal.
const FROM = (() => { try { return fs.realpathSync.native(CORE); } catch { return CORE; } })();
birth = await import(pathToFileURL(path.join(FROM, 'ops', 'scripts', 'lib', 'dashboard-ownership.mjs')))
  .then((m) => m.processSnapshot().get(process.pid)?.birth ?? null).catch(() => null);
const phase = (args) => run(process.execPath, [path.join(FROM, 'ops', 'scripts', 'upgrade.mjs'), ...args, '--ws', WS, '--port', String(PORT), '--owner-pid', String(process.pid), '--update-attempt', attempt], { cwd: FROM, env: installEnv });
/** The result of a commit or rollback that failed, from what upgrade.mjs printed. */
const failedState = (output) => (/Rolled back:|: rolled-back\./.test(output) ? 'rolled-back' : /Rolled back, except|rollback-incomplete/.test(output) ? 'rollback-incomplete' : 'failed');
let result = { state: flag('--restart-only') ? 'restarted' : 'updated', what };
let txn = null;
if (!flag('--restart-only')) {
  // B3: everything that can fail without touching what runs (the installs, the smoke test, the new
  // core's check of the planned packs and lock) fails here, while the dashboard is still up.
  status('preparing', { what });
  const prep = phase(['--phase', 'prepare', ...(p.planId ? ['--expected-plan', p.planId] : []), ...allowStopped, ...fromArgs, ...onlyArgs]);
  log(prep.output.trim());
  try { txn = JSON.parse(String(prep.stdout).trim().split('\n').at(-1)).txn ?? null; } catch { /* no transaction */ }
  if (prep.status !== 0 || !txn) {
    const cut = await interrupted();
    if (cut) log(phase(['--recover', '--yes']).output.trim()); // nothing was switched: abandon it
    const error = cut || upgradeError(prep.output) || `upgrade.mjs --phase prepare exited ${prep.status}`;
    status('failed', { what, error, phase: 'prepare' });
    say(`\nNot updated; the dashboard was not stopped: ${error}`);
    process.exit(1);
  }
}
let stopped = false;
let committed = false;
// Asks a started dashboard for a page. Read before the switch: what runs here is the from-core's own.
let pageCheck = null;
status('stopping', { what, txn });
try {
  const cut = txn && await interrupted();
  if (cut) throw new Error(cut);
  // A core without this file has no such page either (--core can name an older one): nothing to ask then.
  const checkFile = path.join(FROM, 'ops', 'scripts', 'lib', 'page-check.mjs');
  if (txn && fs.existsSync(checkFile)) pageCheck = await import(pathToFileURL(checkFile).href);
  // Repeat the workspace/port check at the shutdown boundary, before even pack
  // services are touched. The standalone copy asks the installed core for proof.
  inBackground = selectLaunchAdapter() === true;
  const stop = stopDashboard();
  if (!stop.ok) {
    // Ctrl+C reached the stop itself: the dashboard may go down all the same, and then it has to come back.
    const cutStop = await interrupted();
    if (cutStop) for (let i = 0; i < 40 && !stopped; i++) { stopped = !(await listening(PORT)); if (!stopped) await sleep(250); }
    throw new Error(cutStop || stop.why);
  }
  for (let i = 0; i < 40 && (await listening(PORT)); i++) await sleep(250);
  if (await listening(PORT)) throw new Error(`dashboard still listens on port ${PORT} after stopping; refusing to install over it`);
  stopped = true;
  if (txn) {
    status('upgrading', { what, txn });
    // The switch, the migrations (V3) and the new core's check (V2); a failure has rolled back when it exits.
    const up = phase(['--phase', 'commit', '--txn', txn, '--yes', ...(flag('--stop-mcp') ? ['--stop-mcp'] : [])]);
    log(up.output.trim());
    if (up.status === 0) {
      committed = true;
      // The log alone would have them: they go with the result, to the closing lines and to the dashboard.
      const said = await import(pathToFileURL(path.join(FROM, 'ops', 'scripts', 'lib', 'codex-doctor-rows.mjs')).href).then((m) => m.codexSaid?.(up.output)).catch(() => null);
      if (said?.length) result = { ...result, codex: said };
      const rules = await import(pathToFileURL(path.join(FROM, 'ops', 'scripts', 'lib', 'core-rules-said.mjs')).href).then((m) => m.rulesSaid(up.output)).catch(() => []);
      if (rules.length) result = { ...result, rules };
    }
    else result = { state: failedState(up.output), what, error: [await interrupted(), upgradeError(up.output)].filter(Boolean).join(': ') || `upgrade.mjs --phase commit exited ${up.status}` };
  }
} catch (e) {
  result = { state: 'failed', what, error: e.message };
  log(`failed: ${e.message}`);
}
/** upgrade.mjs refused because another installer holds versions/.install.lock: #40's refusal text (lib/versions.mjs takeInstallLock). */
const busyOutput = (output) => /another install, update or rollback runs in /.test(String(output));
const recoverCommand = () => `node "${path.join(FROM, 'ops', 'scripts', 'upgrade.mjs')}" --recover --ws "${WS}" --yes`;
// A transaction that never reached its switch is abandoned, not left prepared. A refused rollback (another
// installer holds versions/.install.lock: busy) leaves it prepared; the running release is untouched.
if (txn && !stopped) {
  const abandon = phase(['--phase', 'rollback', '--txn', txn]);
  log(abandon.output.trim());
  if (abandon.status !== 0 && unfinished(txn)) result = { ...result, error: `${result.error ?? 'the update stopped before the switch'}; its prepared transaction ${txn} could not be abandoned (${upgradeError(abandon.output) || unfinished(txn)}). The running release is untouched. ${busyOutput(abandon.output) ? 'Once the other installer finishes, run' : 'Run'} ${recoverCommand()}` };
}

/** The transaction's journal state when it is not finished (committed, rolled-back, abandoned), else null. */
function unfinished(id) {
  try {
    const state = JSON.parse(fs.readFileSync(path.join(dir, 'txn', id, 'journal.json'), 'utf8')).state;
    return ['committed', 'rolled-back', 'abandoned'].includes(state) ? null : state;
  } catch { return 'unreadable'; }
}
// A commit that died (killed, or its own rollback threw) leaves a half-switched selection: recover it
// while the dashboard is still stopped (4.6), and start nothing unless the previous selection is back.
let noStart = false;
if (txn && stopped && !committed && unfinished(txn)) {
  log(`Transaction ${txn} is ${unfinished(txn)} after the failed commit; recovering it with the dashboard stopped.`);
  status('rolling-back', { what, txn, error: result.error });
  log(phase(['--recover', '--yes']).output.trim());
  const left = unfinished(txn);
  if (left === 'rollback-incomplete') result = { ...result, state: 'rollback-incomplete' }; // links, lock and state.json are the previous selection
  else if (left) {
    noStart = true;
    result = { state: 'failed', what, error: `${result.error ?? 'the commit failed'}; recovery did not finish (transaction ${txn} is ${left}), so the dashboard was not started. Run: ${recoverCommand()}` };
  } else result = { ...result, state: 'rolled-back' };
}

/** Build (the adapter's prepare) and start the dashboard of whatever selection is on disk now. */
async function buildAndStart() {
  if (launchAdapter && txn) {
    log(`Preparing dashboard build through ${launchAdapter}.`);
    const prep = run(process.execPath, adapterArgs('prepare'));
    if (prep.output.trim()) log(prep.output.trim());
    if (prep.status !== 0) throw new Error('Launch adapter could not prepare the dashboard build. See the update log.');
  }
  // Refused/unverified stop is not permission to launch another dashboard.
  if (!stopped) return;
  await startDashboard();
  if (!pageCheck) return;
  // A port that listens says nothing about the pages: ask for one. The same for the previous release after a rollback.
  // Committed: this is the new release. Else it is the previous one, and a Ctrl+C that led here must not cut its check short.
  const newRelease = committed;
  say(`Asking the dashboard for a page (up to ${Math.max(1, Math.round(START_WAIT_MS * 6 / 60_000))} minutes).`);
  const seen = await pageCheck.pagesShown(PORT, { timeoutMs: START_WAIT_MS * 6, stop: () => newRelease && !!signal });
  if (seen.ok) return;
  if (newRelease && signal) throw Object.assign(new Error(`interrupted (${signal})`), { cut: true });
  throw Object.assign(new Error(`${seen.why}; its output is in ${inBackground ? 'dodd logs' : restartLog}`), { pages: true });
}
/** What the new release did not do, for the lines of a way back. */
const newFailed = (e) => (e.cut ? 'the update was stopped before the new dashboard showed a page' : e.pages ? 'the new dashboard did not show its pages' : 'the new release did not start');
let startError = null;
if (!noStart) {
  if (stopped) status('starting', { what, txn });
  try { await buildAndStart(); } catch (e) { startError = e; }
}
if (committed && startError) {
  // V4: the new release does not build or start. It never becomes the working selection.
  log(`Rolling back: ${newFailed(startError)} (${startError.message}).`);
  status('rolling-back', { what, txn, error: startError.message });
  let blocked = null;
  // It started: its launcher may live on although the port is closed at this moment, and would start the server again.
  const listens = await listening(PORT);
  if (listens || startError.pages || startError.cut) {
    const s2 = stopDashboard(); // only with the launcher's ownership proof
    if (!s2.ok) blocked = listens ? s2.why : null;
    else for (let i = 0; i < 40 && (await listening(PORT)); i++) await sleep(250);
    if (!blocked && await listening(PORT)) blocked = `something still listens on port ${PORT}`;
  }
  if (blocked) {
    // Moving links under a live process would mix two releases, and the old dashboard could not take the port.
    committed = false;
    result = { state: 'failed', what, txn, error: `${newFailed(startError)} (${startError.message}), and what holds port ${PORT} could not be stopped (${blocked}): nothing was rolled back. Stop it, then run ${recoverCommand()}` };
    status(result.state, result);
    say(`\n${result.state}: ${result.error}`);
    process.exit(1);
  }
  const back = phase(['--phase', 'rollback', '--txn', txn]);
  log(back.output.trim());
  committed = false;
  // A refused or unfinished rollback (#40: busy, another installer holds versions/.install.lock) moved nothing: the
  // selection on disk is still the release that did not start, so it is not started again as "the previous one".
  // `verified`: the rollback was refused before it moved anything (#40: another installer holds the lock);
  // `rolling-back`: it stopped part-way; `unreadable`: its journal cannot be read. None leaves the previous selection
  // known to be on disk, so nothing starts.
  // `rollback-incomplete`: the links are back and only a migration revert conflicted: the previous release starts.
  const left = back.status !== 0 ? unfinished(txn) : null;
  const reason = upgradeError(back.output) || `upgrade.mjs --phase rollback exited ${back.status}`;
  if (left === 'verified') {
    result = { state: 'failed', what, txn, error: `${newFailed(startError)} (${startError.message}), and its rollback was refused (${reason}): nothing was rolled back and the dashboard was not started. ${busyOutput(back.output) ? 'Once the other installer finishes, run' : 'Run'} ${recoverCommand()}, then dodd start${portHint}` };
  } else if (left === 'rolling-back' || left === 'unreadable') {
    result = { state: 'failed', what, txn, error: `${newFailed(startError)} (${startError.message}), and its rollback did not finish (${reason}; transaction ${txn} is ${left}): the dashboard was not started. Run ${recoverCommand()}, then dodd start${portHint}` };
  } else {
    const upgradeState = back.status === 0 ? 'rolled-back' : failedState(back.output);
    const incomplete = upgradeState === 'rollback-incomplete' || left === 'rollback-incomplete'
      ? `; the rollback left files a migration changed (${reason}): restore them and run ${recoverCommand()}, or keep them: ${recoverCommand()} --keep-changes` : '';
    let oldError = null;
    let oldPages = false;
    restartLabel = 'restart-previous';
    try { selectLaunchAdapter(); await buildAndStart(); } catch (e) { oldError = e.message; oldPages = e.pages === true; }
    // No further round: the previous release is started and asked once, and stays as it is.
    result = oldPages
      ? { state: 'failed', what, upgradeState, error: `${newFailed(startError)} (${startError.message}); after the rollback the previous dashboard did not show its pages either (${oldError}). The files on disk are the previous release${incomplete}. It is left running: its output says why; after the repair run dodd stop${portHint}, then dodd start${portHint}.` }
      : oldError
      ? { state: 'failed', what, upgradeState, error: `${newFailed(startError)} (${startError.message}); after the rollback the previous release did not start either (${oldError}). The files on disk are the previous release${incomplete}.` }
      : { state: upgradeState, what, error: startError.cut
        ? `interrupted (${signal}), so the previous version runs again${incomplete}`
        : startError.pages
        ? `the new dashboard did not show its pages, so the previous version runs again (${startError.message})${incomplete}`
        : `the new release did not start: ${startError.message}${incomplete}` };
  }
} else if (startError) {
  result = { ...result, upgradeState: result.state, state: 'failed', error: [result.error, `restart failed: ${startError.pages ? 'the dashboard did not show its pages: ' : ''}${startError.message}`].filter(Boolean).join('; ') };
}
if (committed) {
  const fin = phase(['--phase', 'finalize', '--txn', txn]);
  log(fin.output.trim());
  if (fin.status !== 0) {
    result = { ...result, unfinalized: upgradeError(fin.output) || `upgrade.mjs --phase finalize exited ${fin.status}` };
    say(`The update runs, but it was not finalized (${result.unfinalized}); with the dashboard running, ${recoverCommand()} finishes it.`);
  }
}
status(result.state, result);
log(`\n${result.state}${result.error ? `: ${result.error}` : ''}`);
console.log(hidden(outcome(result)));
process.exit(result.state === 'updated' || result.state === 'restarted' ? 0 : 1);
