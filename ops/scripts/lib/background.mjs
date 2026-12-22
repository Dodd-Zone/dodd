// `dodd start --background`: this workspace's dashboard without a terminal.
//
//   dodd start --background        waits until the dashboard answers as this workspace's, then returns
//     └ background-runner.mjs      detached, no console; writes the log (start-log.mjs, log-mask.mjs)
//         └ dodd start             the same foreground start, so every launch strategy works: stock,
//                                  staging and a pack's launch adapter
//
// The runner's claim is <ws>/.dodd/run/background.json. Like the launcher's own claim
// (dashboard-ownership.mjs) it holds the OS identity of a process: a pid alone proves nothing.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { readJson } from '../../../packages/core-lib/src/scheduler-lease.mjs';
import { listening } from './action-runtime.mjs';
import { chainTo, inspectDashboardOwner, liveDashboardClaim, processSnapshot, sameProcess } from './dashboard-ownership.mjs';
import { logDirOf, startLogs, tailLines } from './start-log.mjs';

export const backgroundFile = (ws) => path.join(ws, '.dodd', 'run', 'background.json');
// The runner's own reasons to end before its first log line (a later exit code is the start's own).
export const EXIT_HELD = 75;
export const EXIT_NO_IDENTITY = 76;
export const EXIT_NO_CLAIM = 77;
export const EXIT_NO_LOG = 78;
export const START_MARK = '[runner] background start';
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
 * This workspace's dashboard before a start: { state, port?, pid? }.
 *   running    it answers on `port`, or its launcher provably owns the listener there
 *   elsewhere  its launcher runs on another port
 *   starting   its launcher runs, but nothing answers yet
 *   silent     what has the port did not answer in time: a busy dashboard, or another program
 *   other      another workspace's dashboard has the port; foreign: another program has it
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
    const answer = await askDashboard(ws, port);
    if (answer?.ours) return { state: 'running', port, pid: answer.pid };
    let proof = null;
    try { proof = inspectDashboardOwner(ws, port); } catch { /* unproven: not ours */ }
    if (proof) return { state: 'running', port, pid: proof.root };
    const claim = claims();
    if (claim && claim.port !== port) return { state: 'elsewhere', port: claim.port };
    if (answer?.silent) return claim ? { state: 'starting', port, pid: (claim.runner ?? claim.owner).pid } : { state: 'silent', port };
    return { state: answer ? 'other' : 'foreign', port };
  }
  const claim = claims();
  if (!claim) return { state: 'free' };
  return claim.port === port ? { state: 'starting', port, pid: (claim.runner ?? claim.owner).pid } : { state: 'elsewhere', port: claim.port };
}

/**
 * Before any start: null to go on, or the exit code after saying why nothing was started.
 * 0: this workspace's dashboard already runs on that port; 2: something is in the way.
 * A launcher that is on its way out (an update stops, then starts at once) gets `graceMs` to finish.
 */
export async function alreadyRunning(ws, port, { graceMs = 20_000, say = console.log, warn = console.error } = {}) {
  const url = (p) => `http://localhost:${p}`;
  const end = Date.now() + graceMs;
  let found = await dashboardState(ws, port);
  while (found.state === 'starting' && Date.now() < end) { await delay(500); found = await dashboardState(ws, port); }
  switch (found.state) {
    case 'free': return null;
    case 'running': say(`Dodd already runs for this workspace: ${url(port)}. Nothing was started. To restart it: dodd start --restart`); return 0;
    case 'elsewhere': warn(`Dodd already runs for this workspace on another port: ${url(found.port)}. Nothing was started. Stop it first: dodd stop --port ${found.port}`); return 2;
    case 'starting': warn(`Dodd is already starting for this workspace (launcher pid ${found.pid}), but ${url(port)} does not answer yet. Nothing was started. Wait for it, or stop it: dodd stop --port ${port}`); return 2;
    case 'other': warn(`Port ${port} serves the Dodd dashboard of another workspace. Nothing was started. Pick another port: dodd start --port <n>`); return 2;
    case 'silent': warn(`Port ${port} is in use, but what has it did not answer in time. It can be a Dodd dashboard that is busy or still starting, or another program. Nothing was started. Wait a moment and try again, or pick another port: dodd start --port <n>`); return 2;
    default: warn(`Port ${port} is used by another program, not by Dodd. Nothing was started. Stop that program, or pick another port: dodd start --port <n>`); return 2;
  }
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
 * End `root` and its descendants, each proven by its OS identity at every step; never this process or an
 * ancestor of it. True when all are gone. POSIX first gets one SIGTERM where `ask` says (a second one would
 * cut the launcher's own graceful stop short); Windows has no such signal.
 */
export async function endTree(root, { ask = (rows) => rows.filter((r) => r.pid === root.pid), graceMs = 15_000, snapshot = processSnapshot, seen = [] } = {}) {
  const known = new Map(seen.map((row) => [row.pid, row])); // of an earlier look at this tree: found even when root is gone
  const survivors = () => {
    const rows = snapshot();
    if (known.size === 0 && !sameProcess(root, rows.get(root.pid))) return [];
    if (chainTo(process.pid, root.pid, rows)) throw new Error('refused: this command runs inside the background start');
    // An ended parent stays known, so what it had started is still found under it.
    const all = new Map([...known, ...rows]);
    for (const row of rows.values()) if (chainTo(row.pid, root.pid, all)) known.set(row.pid, row);
    return [...known.values()].filter((row) => sameProcess(row, rows.get(row.pid))).sort((a, b) => a.born - b.born);
  };
  const signal = (rows, name) => { for (const row of rows) { try { process.kill(row.pid, name); } catch { /* gone */ } } };
  let left = survivors();
  if (left.length && process.platform !== 'win32') {
    signal(ask(left), 'SIGTERM');
    for (const end = Date.now() + graceMs; left.length && Date.now() < end;) { await delay(200); left = survivors(); }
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
  let background = null;
  try { background = liveBackground(ws); } catch { /* unproven: the strategy's own stop only */ }
  if (background?.port !== port) background = null;
  const status = await stop(!!background);
  if (!background) return status;
  const alive = () => { try { return !!liveBackground(ws); } catch { return true; } };
  if (status === 0) for (const end = Date.now() + waitMs; Date.now() < end && alive();) await delay(200);
  if (!alive()) return status;
  if (!await endTree(background.runner)) { console.error(`The background start (runner pid ${background.runner.pid}) did not stop.`); return 1; }
  dropClaim(ws, (r) => r.nonce === background.nonce);
  console.log(`Stopped the background start (runner pid ${background.runner.pid}).`);
  return await listening(port) ? status || 1 : 0;
}

/**
 * End the runner this command spawned and everything below it, claimed or not. `runner` is a child this
 * process has not seen exit, so its pid cannot be another process's: that is the proof of its identity.
 */
async function endSpawned({ ws, runner, ended, stop }) {
  let root = null;
  const seen = new Map();
  const look = () => {
    try {
      const rows = processSnapshot();
      if (!root && !ended() && rows.get(runner.pid)?.ppid === process.pid) seen.set(runner.pid, root = rows.get(runner.pid));
      const all = new Map([...seen, ...rows]);
      if (root) for (const row of rows.values()) if (chainTo(row.pid, root.pid, all)) seen.set(row.pid, row);
    } catch { /* processes cannot be read: the child's handle is what is left */ }
  };
  look();
  // The strategy's own stop first, for a launcher that can end in good order. What starts meanwhile is watched.
  let over = false;
  stop().catch(() => {}).finally(() => { over = true; });
  while (!over) { await delay(300); look(); }
  if (!root) {
    if (!ended()) runner.kill('SIGKILL');
    for (let i = 0; i < 25 && !ended(); i++) await delay(200);
    return ended();
  }
  const gone = await endTree(root, { seen: [...seen.values()] });
  if (gone) dropClaim(ws, (r) => sameProcess(r.runner, root));
  return gone;
}

/** Start the runner and wait. 0 once this workspace's dashboard answers from the runner's own processes. */
export async function startBackground({ ws, port, strategy, command, env, timeoutS, stop }) {
  let interrupted = false;
  const interrupt = () => { interrupted = true; };
  process.on('SIGINT', interrupt); // before the spawn: from here on, an end is an end of the runner too
  try {
    const since = Date.now() - 1000;
    const runner = spawn(process.execPath, [RUNNER, ws, String(port), strategy, ...command], { cwd: ws, env, detached: true, windowsHide: true, stdio: 'ignore' });
    await new Promise((resolve, reject) => { runner.once('spawn', resolve); runner.once('error', reject); });
    runner.unref();
    const dir = logDirOf(ws);
    console.log(`Starting Dodd in the background (log: ${dir}) ...`);
    const url = `http://localhost:${port}`;
    const ended = () => runner.exitCode !== null || runner.signalCode !== null;
    const answers = async () => {
      const answer = await askDashboard(ws, port, { timeoutMs: 30_000 }); // `next dev` compiles each route on its first request
      if (!answer?.ours) return false;
      try { return chainTo(answer.pid, runner.pid, processSnapshot()); } catch { return false; }
    };
    const end = Date.now() + timeoutS * 1000;
    while (!ended() && !interrupted && Date.now() < end) {
      if (await listening(port) && await answers() && !ended()) {
        console.log(`Dodd runs in the background: ${url} (runner pid ${runner.pid})\nSee its log with dodd logs -f; stop it with dodd stop.`);
        return 0;
      }
      await delay(300);
    }
    const alone = ended();
    if (alone && !lastLines(ws, runner.pid, since).length) {
      if (runner.exitCode === EXIT_HELD) {
        const code = await alreadyRunning(ws, port);
        if (code === null) console.error('Dodd did not start: another start for this workspace was in the way, and it is over now. Try again.');
        return code ?? 1;
      }
      const reason = { [EXIT_NO_IDENTITY]: 'this system does not let it read process identities, which a background start needs. Use dodd start.',
        [EXIT_NO_CLAIM]: `it cannot write in ${path.dirname(backgroundFile(ws))}. Check that this is a folder you may write to.`,
        [EXIT_NO_LOG]: `it cannot make its log folder ${dir}. Check that nothing else has that name and that you may write there.` }[runner.exitCode];
      if (reason) { console.error(`Dodd did not start: ${reason}`); return 1; }
    }
    const why = interrupted ? 'interrupted' : alone ? `the start ended with ${runner.exitCode ?? runner.signalCode}` : `no answer on ${url} within ${timeoutS} s`;
    if (!alone && !await endSpawned({ ws, runner, ended, stop })) {
      console.error(`The background start (${why}) could not be ended: runner pid ${runner.pid} or something it started still runs. Try dodd stop --port ${port}.`);
      return 1;
    }
    const lines = lastLines(ws, runner.pid, since);
    console.error(`Dodd did not start in the background: ${why}. ${lines.length ? 'The last lines of its log:' : `It wrote nothing to its log in ${dir}.`}`);
    for (const line of lines) console.error(`  ${line}`);
    // One stopped here ends with the stop's code or signal; only a start that ended by itself has its own.
    return alone && runner.exitCode > 0 ? runner.exitCode : 1;
  } finally { process.off('SIGINT', interrupt); }
}
