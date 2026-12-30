// `dodd start --background`: this workspace's dashboard without a terminal.
//
//   dodd start --background        waits until the dashboard answers as this workspace's, then returns
//     └ background-runner.mjs      no terminal; writes the log (start-log.mjs, log-mask.mjs). On Windows a
//         │                        helper starts it, so it holds nothing of the caller's (startRunner)
//         └ dodd start             the same foreground start, so every launch strategy works: stock,
//                                  staging and a pack's launch adapter
//
// After a crash the runner starts that foreground start again (afterExit), and it is the only layer that
// does: the supervisor inside the launcher restarts single parts while the launcher lives, and nothing
// restarts a foreground start or the runner itself.
//
// The runner's claim is <ws>/.dodd/run/background.json. Like the launcher's own claim
// (dashboard-ownership.mjs) it holds the OS identity of a process: a pid alone proves nothing.
import fs from 'node:fs';
import path from 'node:path';
import { spawn, wholeEnv } from '../../../packages/core-lib/src/child-process.mjs';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { windowsPowerShell } from '../../../packages/core-lib/src/program-paths.mjs';
import { readJson } from '../../../packages/core-lib/src/scheduler-lease.mjs';
import { writeReceiptAtomic } from './update-receipts.mjs';
import { probeMcp } from '../../../packages/core-lib/src/service-health.mjs';
import { listening } from './action-runtime.mjs';
import { chainTo, inspectDashboardOwner, inspectLeftWeb, liveDashboardClaim, processSnapshot, sameProcess, unseenOwnerHint } from './dashboard-ownership.mjs';
import { logDirOf, startLogs, tailLines } from './start-log.mjs';

export const backgroundFile = (ws) => path.join(ws, '.dodd', 'run', 'background.json');
// The runner's own reasons to end before its first log line (a later exit code is the start's own).
export const EXIT_HELD = 75;
export const EXIT_NO_IDENTITY = 76;
export const EXIT_NO_CLAIM = 77;
export const EXIT_NO_LOG = 78;
export const START_MARK = '[runner] background start';
// The waits before the restarts after a crash: as many restarts as waits, then Dodd stays off. A run that
// was up for STABLE_MS starts the count again.
export const RESTART_WAITS_MS = [2000, 15_000, 30_000];
export const STABLE_MS = 10 * 60_000;
const DEFAULT_TIMEOUT_S = 600; // `next dev` on a cold cache takes minutes
const RUNNER = fileURLToPath(new URL('./background-runner.mjs', import.meta.url));

const real = (p) => { try { return fs.realpathSync.native(p); } catch { return path.resolve(p); } };
const samePath = (a, b) => (process.platform === 'win32' ? real(a).toLowerCase() === real(b).toLowerCase() : real(a) === real(b));

export const newRecord = ({ ws, ...rest }) => ({ schema: 1, kind: 'dodd-background', workspace: real(ws), ...rest });

/**
 * The one place that decides whether a claim belongs to this workspace, by its real path: a copied folder
 * carries the claim of the workspace it was copied from.
 */
export const ownRecord = (r, ws) => (r?.schema === 1 && r.kind === 'dodd-background' && r.workspace === real(ws) && Number.isInteger(r.port) &&
  sameProcess(r.runner, r.runner) && Number.isFinite(r.runner.born) && typeof r.nonce === 'string' ? r : null);
export const backgroundRecord = (ws) => ownRecord(readJson(backgroundFile(ws)), ws);

/** The claim of a background start whose runner is alive now, or null. Throws when processes cannot be read. */
export function liveBackground(ws, { snapshot = processSnapshot } = {}) {
  const record = backgroundRecord(ws);
  return record && sameProcess(record.runner, snapshot().get(record.runner.pid)) ? record : null;
}

export const stopFile = (ws) => path.join(ws, '.dodd', 'run', 'background-stop.json');
export const endedFile = (ws) => path.join(ws, '.dodd', 'run', 'background-ended.json');

/** `dodd stop` has asked the runner with this nonce to end: what ends now is no crash. */
export const stopAsked = (ws, nonce) => [nonce, '*'].includes(readJson(stopFile(ws))?.nonce);

/**
 * A claim file that gives nothing to go by (cut short, not readable, fields missing): its path, else null. Only
 * "there is no such file" counts as none. Another workspace's complete claim is read, and left alone.
 */
export function claimUnread(ws) {
  const file = backgroundFile(ws);
  let claim;
  try { claim = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return ['ENOENT', 'ENOTDIR'].includes(e.code) ? null : file; }
  return typeof claim?.workspace === 'string' && ownRecord(claim, claim.workspace) ? null : file;
}

/** A claim whose runner cannot be looked for: it cannot be read, or the processes cannot. Its path, else null. */
export function unsureClaim(ws) {
  const unread = claimUnread(ws);
  if (unread) return unread;
  try { liveBackground(ws); return null; } catch { return backgroundFile(ws); }
}

/**
 * Before this workspace's dashboard is ended on purpose: tell its background start, so that it is not taken
 * for a crash. Null when none runs for `port` or when this command is part of that very start. `doubt`: the claim
 * cannot be checked; the note then goes to whichever runner there is, and stopConfirmed says how it went.
 * `noted: false`: the note could not be written, so the runner itself has to be ended first.
 */
export function askBackgroundStop(ws, port) {
  const doubt = tellUnread(ws);
  if (doubt) return { doubt };
  let record = null;
  try {
    record = liveBackground(ws);
    if (record?.port !== port || chainTo(process.pid, record.runner.pid, processSnapshot())) return null;
  } catch { return null; /* unproven: nothing is told and nothing ended */ }
  try { writeReceiptAtomic(stopFile(ws), { nonce: record.nonce }); return { record, noted: true }; }
  catch (e) { console.error(`The stop could not be noted for the background start (${e.code ?? 'error'}); it is ended itself.`); return { record, noted: false }; }
}

/** Such a claim names no runner: the stop note then speaks to whichever one runs. Null when nothing is in doubt. */
function tellUnread(ws) {
  const file = unsureClaim(ws);
  if (!file) return null;
  try { writeReceiptAtomic(stopFile(ws), { nonce: '*' }); return { file }; } catch (e) { return { file, failed: e.code ?? 'error' }; }
}

/**
 * After a stop with `doubt`: a runner that got the note takes its claim away as it leaves. True when that has
 * happened or there was no doubt. Else it says that the background start may still be on.
 */
export async function stopConfirmed(ws, doubt, waitMs = 10_000) {
  if (!doubt) return true;
  if (!doubt.failed) {
    // Checked and no live start: a claim that can be read again may still name a process that runs.
    const settled = () => { try { return !unsureClaim(ws) && !liveBackground(ws); } catch { return false; } };
    for (const end = Date.now() + waitMs; Date.now() < end && !settled();) await delay(200);
    if (settled()) return true;
  }
  console.error(`The stop could not make sure that this workspace's background start is off: its claim ${doubt.file} cannot be checked${doubt.failed ? `, and it could not be told, because ${stopFile(ws)} cannot be written (${doubt.failed})` : ''}. Dodd can come up again. Look with dodd status; if no background start runs for this workspace, delete that file.`);
  return false;
}

/** End the runner `record` names, by its proven identity, and its claim. False when it still runs. */
export async function endRunner(ws, record) {
  if (!await endTree(record.runner)) { console.error(`The background start (runner pid ${record.runner.pid}) did not stop.`); return false; }
  dropClaim(ws, (r) => r.nonce === record.nonce);
  console.log(`Stopped the background start (runner pid ${record.runner.pid}).`);
  return true;
}

/** Wait until the runner of `record` is gone; one that stays is ended. False when it still runs. */
export async function runnerGone(ws, record, waitMs = 10_000) {
  const alive = () => { try { return liveBackground(ws)?.nonce === record.nonce; } catch { return true; } };
  for (const end = Date.now() + waitMs; Date.now() < end && alive();) await delay(200);
  return !alive() || endRunner(ws, record);
}

/** Why this workspace's background start gave up restarting, or null. A copied folder's note is not its own. */
export function endedNote(ws) {
  const note = readJson(endedFile(ws));
  return note?.schema === 1 && note.workspace === real(ws) && typeof note.why === 'string' && Number.isInteger(note.port) ? note : null;
}
export const writeEnded = (ws, port, why) => writeReceiptAtomic(endedFile(ws), { schema: 1, workspace: real(ws), port, why, at: new Date().toISOString() });

/**
 * What the runner does when the start it ran has ended: { restart: true, waitMs }, or { restart: false, why }
 * with `gaveUp` where Dodd stays off although it crashed. `ready`: this background start had a dashboard that
 * answered. `restarts`: since the last stable run. An update or rollback at work is waited for before this.
 */
export function afterExit({ code, ending = false, stopped = false, ready, taken = false, restarts, waits = RESTART_WAITS_MS }) {
  if (ending) return { restart: false, why: 'asked to end' };
  if (stopped) return { restart: false, why: 'stopped by dodd stop' };
  if (code === 0) return { restart: false, why: 'the dashboard was stopped in good order' };
  if (!ready) return { restart: false, why: 'the dashboard never came up' };
  if (restarts >= waits.length) {
    const what = taken ? `could not start: the port is taken by ${taken}, after ${restarts} restarts` : `crashed again after ${restarts} restarts`;
    return { restart: false, gaveUp: true, why: `the dashboard ${what} (last exit ${code}); Dodd stays off` };
  }
  return { restart: true, waitMs: waits[restarts] };
}

/** Remove the claim `mine` names; a newer start's claim stays. */
export function dropClaim(ws, mine) {
  const record = backgroundRecord(ws);
  if (record && mine(record)) fs.rmSync(backgroundFile(ws), { force: true });
}

/**
 * Who answers on the port: { ours, pid } for a Dodd dashboard (ours: it serves this workspace), { silent: true }
 * when nothing answered in time, null for an answer that is not Dodd's.
 * /api/health names the serving process; /api/workspace-config names its workspace.
 */
export async function askDashboard(ws, port, { timeoutMs = 5000 } = {}) {
  const { httpJson } = await import('./service-supervisor.mjs');
  let late = false;
  const ask = async (url) => {
    const from = Date.now();
    const answer = await httpJson(port, url, { timeoutMs, headers: { host: `127.0.0.1:${port}` } });
    late ||= !answer && Date.now() - from >= timeoutMs * 0.9; // else: refused, cut off, or not HTTP
    return answer;
  };
  const health = await ask('/api/health?scope=web');
  if (late) return { silent: true };
  const pid = health?.body?.roles?.web?.pid;
  if (health?.status !== 200 || health.body?.schema !== 'dodd.health/1' || !Number.isInteger(pid)) return null;
  const file = (await ask('/api/workspace-config'))?.body?.path;
  if (late) return { silent: true };
  return { pid, ours: typeof file === 'string' && path.isAbsolute(file) && samePath(path.dirname(file), ws) };
}

/**
 * This workspace's dashboard before a start: { state, port?, pid?, background? } (`background`: a background start's runner, seen alive, says so).
 *   running    it answers on `port` (`answers`), or its launcher provably owns a listener there that does not
 *   elsewhere  its launcher runs on another port
 *   starting   its launcher runs, but nothing answers yet
 *   left       its launcher was killed, and its web server still has the port
 *   silent     what has the port did not answer in time: a busy dashboard, or another program
 *   other      another workspace's dashboard has the port; foreign: another program has it
 *   mcp        a Dodd MCP server has it, of this workspace or another one
 *   free       nothing of the above
 */
export async function dashboardState(ws, port) {
  const claims = () => {
    try {
      const background = liveBackground(ws);
      // The runner's own child asks too: its parent's claim is its own start, not another one.
      if (background && background.runner.pid !== process.ppid) return background;
    } catch { /* processes cannot be read: go on as a start always did */ }
    return liveDashboardClaim(ws);
  };
  if (await listening(port)) {
    let left = null;
    try { left = inspectLeftWeb(ws, port); } catch { /* unproven: not ours */ }
    if (left) {
      const runner = claims()?.runner; // it ends that web server and starts again
      return runner ? { state: 'starting', port, pid: runner.pid, background: true } : { state: 'left', port, pid: left.root };
    }
    const answer = await askDashboard(ws, port);
    if (answer?.ours) return { state: 'running', port, pid: answer.pid, answers: true };
    let proof = null;
    try { proof = inspectDashboardOwner(ws, port); } catch { /* unproven: not ours */ }
    if (proof) return { state: 'running', port, pid: proof.root };
    const claim = claims();
    if (claim && claim.port !== port) return { state: 'elsewhere', port: claim.port, background: !!claim.runner };
    if (answer?.silent) return claim ? { state: 'starting', port, pid: (claim.runner ?? claim.owner).pid, background: !!claim.runner } : { state: 'silent', port };
    if (answer) return { state: 'other', port };
    const mcp = await probeMcp(port, ws, { timeoutMs: 2000 });
    return { state: mcp.live || mcp.state === 'foreign' ? 'mcp' : 'foreign', port };
  }
  const claim = claims();
  if (!claim) return { state: 'free' };
  const background = !!claim.runner;
  return claim.port === port ? { state: 'starting', port, pid: (claim.runner ?? claim.owner).pid, background } : { state: 'elsewhere', port: claim.port, background };
}

/**
 * Before any start: null to go on, or the exit code after saying why nothing was started.
 * 0: this workspace's dashboard already runs on that port; 2: something is in the way.
 * A launcher that is on its way out (an update stops, then starts at once) gets `graceMs` to finish, and so does what a killed one left.
 */
export async function alreadyRunning(ws, port, { graceMs = 20_000, say = console.log, warn = console.error } = {}) {
  const url = (p) => `http://localhost:${p}`;
  const end = Date.now() + graceMs;
  let found = await dashboardState(ws, port);
  while (['starting', 'left'].includes(found.state) && Date.now() < end) { await delay(500); found = await dashboardState(ws, port); }
  const hint = () => (found.background ? '' : unseenOwnerHint(ws));
  switch (found.state) {
    case 'free': clearLeftovers(ws); return null;
    case 'running': say(`Dodd already runs for this workspace: ${url(port)}. Nothing was started. To restart it: dodd start --restart`); return 0;
    case 'elsewhere': warn(`Dodd already runs for this workspace on another port: ${url(found.port)}. Nothing was started. Stop it first: dodd stop --port ${found.port}${hint()}`); return 2;
    case 'starting': warn(`Dodd is already starting for this workspace (launcher pid ${found.pid}), but ${url(port)} does not answer yet. Nothing was started. Wait for it, or stop it: dodd stop --port ${port}${hint()}`); return 2;
    case 'left': warn(`The main process of this workspace's Dodd was killed, and its web server (pid ${found.pid}) still holds port ${port}. Nothing was started. End it, then start again: dodd stop --port ${port}`); return 2;
    case 'other': warn(`Port ${port} serves the Dodd dashboard of another workspace. Nothing was started. Pick another port: dodd start --port <n>, or DODD_DASHBOARD_PORT`); return 2;
    case 'silent': warn(`Port ${port} is in use, but what has it did not answer in time. It can be a Dodd dashboard that is busy or still starting, or another program. Nothing was started. Wait a moment and try again, or pick another port: dodd start --port <n>`); return 2;
    case 'mcp': warn(`Port ${port} serves a Dodd MCP server, so the dashboard can't have it. Nothing was started. Pick another port for the dashboard: dodd start --port <n>, or DODD_DASHBOARD_PORT. DODD_MCP_PORT moves an MCP server`); return 2;
    default: warn(`Port ${port} is used by another program, not by Dodd. Nothing was started. Stop that program, or pick another port: dodd start --port <n>`); return 2;
  }
}

/** Never in the way of a start: a run folder that cannot be written is the runner's to name. */
function clearLeftovers(ws) {
  try {
    fs.rmSync(endedFile(ws), { force: true });
    const old = backgroundRecord(ws);
    // The look at the processes takes a moment: only the claim that was looked at goes, not a newer one.
    if (old && !liveBackground(ws)) dropClaim(ws, (r) => r.nonce === old.nonce);
  } catch { /* unreadable or unproven: stays */ }
}

/** `--background`, `-d`, `--restart` and `--timeout <seconds>` out of start's arguments (changed in place). */
export function takeStartFlags(args) {
  const flags = { background: false, restart: false, timeoutS: DEFAULT_TIMEOUT_S };
  const rest = [];
  let timeout;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--') { rest.push(...args.slice(i)); break; }
    if (args[i] === '--background' || args[i] === '-d') flags.background = true;
    else if (args[i] === '--restart') flags.restart = true;
    else if (args[i] === '--timeout') timeout = args[++i] ?? '';
    else rest.push(args[i]);
  }
  if (timeout !== undefined) {
    if (!flags.background || !/^[1-9]\d{0,4}$/.test(timeout)) throw new Error('invalid-start-arguments');
    flags.timeoutS = Number(timeout);
  }
  args.splice(0, args.length, ...rest);
  return flags;
}

/** The log lines of the background start with this runner, at most `count`; none when it wrote none. */
function lastLines(ws, pid, since, count = 20) {
  const lines = tailLines(startLogs(logDirOf(ws)).map((f) => f.file), 20_000);
  const from = lines.findLastIndex((l) => l.includes(START_MARK));
  const own = from >= 0 && lines[from].includes(`runner pid ${pid},`) && Date.parse(lines[from].split(' ', 1)[0]) >= since;
  return own ? lines.slice(from).slice(-count) : [];
}

/**
 * Add to `known` (pid -> row, the tree's root among them) what its processes have started, and return whether
 * that is this process too. Another process can have an ended one's number by now: it and what it starts are
 * not part of the tree, and what the ended one had started still is. The start times tell them apart.
 * macOS and Linux give a process whose parent has ended to another parent, but it stays in its process group: the
 * group of `leader` (the runner has its own) belongs to the tree too. Its number is not given out while the group lives.
 * What this process started itself is left out: in the runner, that is the `ps` of macOS that lists the processes.
 */
function growTree(known, rows, leader) {
  const inGroup = (row) => row.pgid === leader?.pid && row.pid !== leader.pid && row.ppid !== process.pid && (!rows.has(leader.pid) || sameProcess(leader, rows.get(leader.pid)));
  const ours = (row) => {
    for (let cur = row, passed = new Set(); cur && !passed.has(cur.pid); passed.add(cur.pid), cur = rows.get(cur.ppid)) {
      if (sameProcess(cur, known.get(cur.pid)) || inGroup(cur)) return true;
      const parent = rows.get(cur.ppid);
      if (!parent || parent.born > cur.born) return known.get(cur.ppid)?.born <= cur.born; // its parent has ended
    }
    return false;
  };
  const found = [...rows.values()].filter(ours);
  for (const row of found) known.set(row.pid, row);
  return found.some((row) => row.pid === process.pid);
}

/** Add what `pid` (a child of this process) has started to `seen` (pid -> row); `leader` as in endTree. */
export function noteTree(seen, pid, leader, rows = processSnapshot()) {
  if (!seen.has(pid) && rows.get(pid)?.ppid === process.pid) seen.set(pid, rows.get(pid));
  if (seen.has(pid)) growTree(seen, rows, leader);
  return seen;
}

/**
 * What the supervisor has written since `since` (ms) about the processes it runs (pid and start time): it
 * changes when one is started again. '' for a start without a supervisor.
 */
export function roleSignature(ws, since) {
  const dir = path.join(ws, '.dodd', 'run');
  let names;
  try { names = fs.readdirSync(dir).filter((name) => /^role-[a-z][a-z0-9-]*\.json$/.test(name)).sort(); } catch { return ''; }
  return names.flatMap((name) => {
    const role = readJson(path.join(dir, name));
    return Date.parse(role?.startedAt) >= since ? [`${name} ${role.pid} ${role.startedAt}`] : [];
  }).join();
}

/**
 * Whether the process list is worth reading again: on Windows that starts a PowerShell and takes processor
 * time, so only when the supervisor started something, or after long; more often where nothing tells.
 */
export const lookDue = ({ signature, seen, ageMs }) => signature !== seen || ageMs >= (signature ? 10 * 60_000 : 60_000);

/**
 * noteTree again, for a tree that changes while it lives: what has ended is forgotten first, so nothing is
 * ever found through a parent that has ended.
 */
export function renewTree(seen, pid, leader, rows = processSnapshot()) {
  for (const [known, row] of seen) if (!sameProcess(row, rows.get(known))) seen.delete(known);
  return noteTree(seen, pid, leader, rows);
}

/**
 * End `root` and its descendants, each proven by its OS identity at every step; never this process or an
 * ancestor of it. True when all are gone. POSIX first gets one SIGTERM where `ask` says (a second one would
 * cut the launcher's own graceful stop short); Windows has no such signal. `leader`: whose process group is part of it.
 * `except`: a process that is left alone, with everything below it.
 */
export async function endTree(root, { ask = (rows) => rows.filter((r) => r.pid === root.pid), graceMs = 15_000, snapshot = processSnapshot, seen = [], leader = root, except = null } = {}) {
  const known = new Map(seen.map((row) => [row.pid, row])); // of an earlier look at this tree: found even when root is gone
  const survivors = () => {
    const rows = snapshot();
    if (known.size === 0) {
      if (!sameProcess(root, rows.get(root.pid))) return [];
      known.set(root.pid, root);
    }
    if (growTree(known, rows, leader)) throw new Error('refused: this command runs inside the background start');
    return [...known.values()].filter((row) => sameProcess(row, rows.get(row.pid)) && !(except && chainTo(row.pid, except, rows))).sort((a, b) => a.born - b.born);
  };
  const signal = (rows, name) => { for (const row of rows) { try { process.kill(row.pid, name); } catch { /* gone */ } } };
  let left = survivors();
  if (left.length && process.platform !== 'win32') {
    const asked = new Set();
    const request = (rows) => { signal(rows, 'SIGTERM'); for (const row of rows) asked.add(row.pid); };
    request(ask(left));
    for (const end = Date.now() + graceMs; left.length && Date.now() < end;) {
      await delay(200);
      left = survivors();
      // What came up after the request and has lost its parent was asked by nobody. While root lives, that is its task.
      if (!left.some((row) => row.pid === root.pid)) request(left.filter((row) => !asked.has(row.pid) && !left.some((p) => p.pid === row.ppid)));
    }
  }
  for (let round = 0; left.length && round < 5; round++) { signal(left, 'SIGKILL'); await delay(200); left = survivors(); }
  return left.length === 0;
}

/**
 * Wrap a strategy's stop: the runner ends when its dashboard does; one that is left (the dashboard never
 * came up, or the strategy's stop could not reach it) is ended with everything it started. `stop` is told
 * whether there is one, and then returns non-zero for "nothing here I could ask".
 */
export async function stopBackground({ ws, port, stop, waitMs = 10_000 }) {
  const doubt = tellUnread(ws);
  let background = null;
  try { background = liveBackground(ws); } catch { /* unproven: the strategy's own stop only */ }
  // A runner for another port, waiting to restart say, is not reached from here: never "nothing to stop".
  if (background && background.port !== port && !await listening(port)) {
    console.error(`This workspace's background start runs on port ${background.port}, not ${port}. Stop it: dodd stop --port ${background.port}`);
    return 2;
  }
  if (background?.port !== port) background = null;
  if (background) {
    let noted = true;
    try { writeReceiptAtomic(stopFile(ws), { nonce: background.nonce }); } catch (e) {
      noted = false;
      console.error(`The stop could not be noted for the background start (${e.code ?? 'error'}); it is ended itself.`);
    }
    // Without the note it would take the stop for a crash: end it first, then whatever it did not start.
    if (!noted) {
      if (!await endRunner(ws, background)) return 1;
      return await listening(port) ? await stop(false) : 0;
    }
  }
  const status = await stop(!!background);
  if (!background) {
    if (!await stopConfirmed(ws, doubt, waitMs)) return status || 1;
    if (status === 0 && endedNote(ws)?.port === port) fs.rmSync(endedFile(ws), { force: true });
    return status;
  }
  const alive = () => { try { return !!liveBackground(ws); } catch { return true; } };
  if (status === 0) for (const end = Date.now() + waitMs; Date.now() < end && alive();) await delay(200);
  // Waiting to restart, it leaves on the note above, perhaps before this looks: nothing runs, so it is stopped.
  if (!alive()) return status && await listening(port) ? status : 0;
  if (!await endRunner(ws, background)) return 1;
  return await listening(port) ? status || 1 : 0;
}

// Windows gives a new process every inheritable handle of its parent, and Node cannot limit that. Run from a
// PowerShell whose output a program reads, the runner and the dashboard would hold that program's pipe, and it
// would wait for them. Start-Process without redirection (ShellExecute) hands no handle on. The helper stays to
// pass the exit code back, and never longer than this command: it does hold the pipe.
const HELPER = `$ErrorActionPreference = 'Stop'; $starter = Get-Process -Id $env:DODD_STARTER_PID; $file = $env:DODD_RUNNER_NODE; $line = $env:DODD_RUNNER_LINE
Remove-Item Env:DODD_STARTER_PID, Env:DODD_RUNNER_NODE, Env:DODD_RUNNER_LINE
$runner = Start-Process -FilePath $file -ArgumentList $line -WindowStyle Hidden -PassThru; $runner.Id
while (-not $runner.HasExited -and -not $starter.HasExited) { Start-Sleep -Milliseconds 200 }
if ($runner.HasExited) { exit $runner.ExitCode }`;

/** Start the runner: { child, pid() }. `child` ends with the runner's exit code; on Windows it is the helper above it. */
function startRunner({ ws, args, env }) {
  // The runner is Dodd starting itself, and on Windows the helper hands its own environment on.
  const own = { ...env, DODD_RUNNER_START: JSON.stringify(args) };
  if (process.platform !== 'win32') {
    const child = spawn(process.execPath, [RUNNER], { cwd: ws, env: wholeEnv(own), detached: true, stdio: 'ignore' });
    return { child, pid: () => child.pid };
  }
  const child = spawn(windowsPowerShell(), ['-NoProfile', '-NonInteractive', '-Command', HELPER], { cwd: ws, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'],
    env: wholeEnv({ ...own, DODD_STARTER_PID: String(process.pid), DODD_RUNNER_NODE: process.execPath, DODD_RUNNER_LINE: `"${RUNNER}"` }) });
  let told = '';
  child.stdout?.on('data', (d) => { told += d; });
  return { child, pid: () => Number(/^(\d+)\r?\n/.exec(told)?.[1]) || null };
}

/**
 * The processes of this start as they are seen: `child` and everything below it. `child` has not exited, so
 * its pid cannot be another process's: that is the proof of its identity, and of what is found under it.
 */
function watchTree(child, ended) {
  const seen = new Map();
  let root = null;
  const look = () => {
    try {
      const rows = processSnapshot();
      if (!root && !ended() && rows.get(child.pid)?.ppid === process.pid) seen.set(child.pid, root = rows.get(child.pid));
      if (root) growTree(seen, rows, root);
      return [...seen.values()].some((row) => sameProcess(row, rows.get(row.pid)));
    } catch { return false; /* processes cannot be read: the child's handle is what is left */ }
  };
  return { look, seen, root: () => root };
}

/** End what this command spawned and everything below it, claimed or not. */
async function endSpawned({ ws, child, tree: { look, seen, root }, ended, stop }) {
  look();
  // The strategy's own stop first, for a launcher that can end in good order. What starts meanwhile is watched.
  let over = false;
  stop().catch(() => {}).finally(() => { over = true; });
  while (!over) { await delay(300); look(); }
  if (!root()) {
    if (!ended()) child.kill('SIGKILL');
    for (let i = 0; i < 25 && !ended(); i++) await delay(200);
    return ended();
  }
  const gone = await endTree(root(), { seen: [...seen.values()] });
  let now = null;
  try { now = processSnapshot(); } catch { /* the claim of a dead runner is stale anyway */ }
  if (gone && now) dropClaim(ws, (r) => !sameProcess(r.runner, now.get(r.runner.pid)));
  return gone;
}

/** Start the runner and wait. 0 once this workspace's dashboard answers from the runner's own processes. */
export async function startBackground({ ws, port, strategy, command, env, timeoutS, stop, start = startRunner }) {
  let interrupted = false;
  const interrupt = () => { interrupted = true; };
  process.on('SIGINT', interrupt); // before the spawn: from here on, an end is an end of the runner too
  try {
    const since = Date.now() - 1000;
    const { child, pid } = start({ ws, args: [ws, String(port), strategy, ...command], env });
    await new Promise((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject); });
    child.unref();
    const dir = logDirOf(ws);
    console.log(`Starting Dodd in the background (log: ${dir}) ...`);
    const url = `http://localhost:${port}`;
    const ended = () => child.exitCode !== null || child.signalCode !== null;
    const tree = watchTree(child, ended);
    const answers = async () => {
      const answer = await askDashboard(ws, port, { timeoutMs: 30_000 }); // `next dev` compiles each route on its first request
      if (!answer?.ours) return false;
      try { return chainTo(answer.pid, child.pid, processSnapshot()); } catch { return false; }
    };
    const end = Date.now() + timeoutS * 1000;
    let looked = false;
    while (!ended() && !interrupted && Date.now() < end) {
      if (!looked && pid()) { tree.look(); looked = true; }
      if (await listening(port) && await answers() && !ended()) {
        // Only said once the runner has seen it too: from then on a crash is a crash of a running Dodd.
        for (let i = 0; i < 50 && !ended() && !backgroundRecord(ws)?.ready; i++) await delay(300);
        if (ended()) break; // gone meanwhile: nothing runs, so this is a failed start
        if (pid() !== child.pid) { // the helper: gone before this command is, so nothing holds the caller's output
          const over = new Promise((resolve) => child.once('exit', resolve));
          child.ref();
          child.kill('SIGKILL');
          await over;
        }
        console.log(`Dodd runs in the background: ${url} (runner pid ${pid()})\nSee its log with dodd logs -f; stop it with dodd stop.`);
        return 0;
      }
      await delay(300);
    }
    const alone = ended() && !tree.look(); // else: ended from outside, while the runner goes on
    if (alone && !lastLines(ws, pid(), since).length) {
      if (child.exitCode === EXIT_HELD) {
        const code = await alreadyRunning(ws, port);
        if (code === null) console.error('Dodd did not start: another start for this workspace was in the way, and it is over now. Try again.');
        return code ?? 1;
      }
      const reason = { [EXIT_NO_IDENTITY]: 'this system does not let it read process identities, which a background start needs. Use dodd start.',
        [EXIT_NO_CLAIM]: `it cannot write in ${path.dirname(backgroundFile(ws))}. Check that this is a folder you may write to.`,
        [EXIT_NO_LOG]: `it cannot make its log folder ${dir}. Check that nothing else has that name and that you may write there.` }[child.exitCode] ??
        (pid() ? null : 'Windows PowerShell could not start its process. Use dodd start.');
      if (reason) { console.error(`Dodd did not start: ${reason}`); return 1; }
    }
    const why = interrupted ? 'interrupted' : alone ? `the start ended with ${child.exitCode ?? child.signalCode}` : `no answer on ${url} within ${timeoutS} s`;
    if (!alone && !await endSpawned({ ws, child, tree, ended, stop })) {
      console.error(`The background start (${why}) could not be ended: runner pid ${pid() ?? 'unknown'} or something it started still runs. Try dodd stop --port ${port}.`);
      return 1;
    }
    const lines = lastLines(ws, pid(), since);
    console.error(`Dodd did not start in the background: ${why}. ${lines.length ? 'The last lines of its log:' : `It wrote nothing to its log in ${dir}.`}`);
    for (const line of lines) console.error(`  ${line}`);
    // One stopped here ends with the stop's code or signal; only a start that ended by itself has its own.
    return alone && child.exitCode > 0 ? child.exitCode : 1;
  } finally { process.off('SIGINT', interrupt); }
}
