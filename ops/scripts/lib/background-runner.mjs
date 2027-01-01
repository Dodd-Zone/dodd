#!/usr/bin/env node
// The process behind `dodd start --background` (background.mjs explains the chain). It has no console and no
// parent to outlive; it owns the log and the claim, runs the foreground start, starts it again after a crash
// (background.mjs, afterExit) and ends when that start ends for any other reason.
//
//   DODD_RUNNER_START='["<workspace>", "<port>", "<strategy>", "<dodd.mjs>", "start", ...]' node background-runner.mjs
//
// (Not in argv: on Windows it is started through ShellExecute, which cuts a long command line.)
// A console process started by a process without a console opens a window on Windows. So the child gets a
// hidden console (windowsHide), and everything below it shares that one.
// DODD_RUNNER_RESTART_WAITS_MS ("200,200") and DODD_RUNNER_STABLE_MS are for tests only.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, wholeEnv } from '../../../packages/core-lib/src/child-process.mjs';
import { setTimeout as delay } from 'node:timers/promises';
import { takeLock } from '../../../packages/core-lib/src/locks.mjs';
import { readJson } from '../../../packages/core-lib/src/scheduler-lease.mjs';
import { EXIT_HELD, EXIT_NO_CLAIM, EXIT_NO_IDENTITY, EXIT_NO_LOG, RESTART_WAITS_MS, STABLE_MS, START_MARK, afterExit, askDashboard, backgroundFile,
  claimUnread, dropClaim, endTree, endedFile, lookDue, newRecord, noteTree, ownRecord, renewTree, roleSignature, stopAsked, stopFile, writeEnded } from './background.mjs';
import { listening } from './action-runtime.mjs';
import { chainTo, processSnapshot, sameProcess } from './dashboard-ownership.mjs';
import { lineMasker, secretValues } from './log-mask.mjs';
import { StartLog, logDirOf } from './start-log.mjs';
import { writeReceiptAtomic } from './update-receipts.mjs';
import { lockHolderGone, pendingTransaction } from './update-transaction.mjs';

const [ws, port, strategy, ...command] = JSON.parse(process.env.DODD_RUNNER_START);
delete process.env.DODD_RUNNER_START; // not for what it starts
const waits = /^\d+(,\d+)*$/.test(process.env.DODD_RUNNER_RESTART_WAITS_MS ?? '') ? process.env.DODD_RUNNER_RESTART_WAITS_MS.split(',').map(Number) : RESTART_WAITS_MS;
const stableMs = Number(process.env.DODD_RUNNER_STABLE_MS) > 0 ? Number(process.env.DODD_RUNNER_STABLE_MS) : STABLE_MS;
// How often the supervisor's records are looked at, which is cheap; lookDue says when the processes are.
const CHECK_MS = 3000;
let runner;
try { runner = processSnapshot().get(process.pid); } catch { /* refused below */ }
if (!sameProcess(runner, runner)) process.exit(EXIT_NO_IDENTITY);

// Asked to end (kill, a shutdown): end what it started first. A closed terminal is not such a request.
// Before the claim and the child, so a request at any moment finds the handler: it runs once they are there.
let child = null, ending = null, requested = false, waiting = false;
process.on('SIGHUP', () => {});
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.once(signal, () => {
    own(`${signal}: stopping`);
    requested = true;
    if (waiting) return; // nothing runs between a crash and the restart
    // It can have ended by now, on the same request: what it started is still in this process group.
    const root = processSnapshot().get(child.pid) ?? { pid: child.pid, birth: 'ended', born: 0 };
    // `dodd start` waits for the launcher it ran: ask that one, or `dodd start` itself when there is none yet.
    const ask = (rows) => { const launcher = rows.filter((r) => r.ppid === child.pid); return launcher.length ? launcher : rows.filter((r) => r.pid === child.pid); };
    ending = endTree(root, { ask, graceMs: 10_000, leader: runner, seen: [root] }).catch(() => {});
  });
}

let log;
try { log = new StartLog(logDirOf(ws)); } catch { process.exit(EXIT_NO_LOG); }
let record = newRecord({ ws, port: Number(port), strategy, runner, nonce: crypto.randomUUID(), startedAt: new Date().toISOString() });
// Another workspace's claim here came with a copied folder: it holds nothing.
const isStale = (old) => !ownRecord(old, ws) || !sameProcess(old.runner, processSnapshot().get(old.runner.pid));
let taken;
try { taken = takeLock(backgroundFile(ws), record, { isStale }); } catch { process.exit(EXIT_NO_CLAIM); }
if (!taken.ok) process.exit(taken.holder ? EXIT_HELD : EXIT_NO_CLAIM);
for (const file of [stopFile(ws), endedFile(ws)]) { try { fs.rmSync(file, { force: true }); } catch { /* status says it cannot read it */ } }

const own = (line) => log.write(`[runner] ${line}`);
log.write(`${START_MARK}: port ${port}, strategy ${strategy}, runner pid ${process.pid}, node ${process.versions.node}`);
const options = { secrets: secretValues(process.env), roots: [[ws, '<workspace>']] };

/** What `dodd status` reads beside the claim: how often it has restarted, and whether one is coming. */
function tell(fields) {
  record = { ...record, ...fields };
  try { if (readJson(backgroundFile(ws))?.nonce === record.nonce) writeReceiptAtomic(backgroundFile(ws), record); } catch { /* status only */ }
}

const running = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code !== 'ESRCH'; } };

// A number proven to be the updater's own stays so for a while: the proof reads the process list.
const proven = new Map();
function sameUpdater({ pid, birth }) {
  if (typeof birth !== 'string') return true;
  const key = `${pid} ${birth}`;
  if (Date.now() - (proven.get(key) ?? 0) < 30_000) return true;
  if (lockHolderGone({ pid, birth })) return false;
  proven.set(key, Date.now());
  return true;
}

/**
 * Whether an update or rollback owns the dashboard now: { why, pid, takesOver }, or null. `takesOver`: it has
 * read that Dodd ran in the background and starts it again itself, so this process has to end. Before that (it
 * prepares, or stops) this process waits: the updater finds it, and if it fails, the crash is still ours. A
 * runner that this updater started is younger than its state, and waits until the updater is done.
 */
function atWork() {
  const status = readJson(path.join(ws, '.dodd', 'updates', 'status.json')); // the updater's: a restart has no transaction
  if (['preparing', 'stopping', 'upgrading', 'starting', 'rolling-back'].includes(status?.state)) {
    const age = Date.now() - Date.parse(status.at);
    // The dashboard writes its first record without a pid, a moment before the updater writes its own. The age
    // limit beside a pid is for a number another process has got since.
    const updater = Number.isInteger(status.pid);
    if (updater ? running(status.pid) && sameUpdater(status) && age < 2 * 3_600_000 : age < 60_000) {
      const takesOver = updater && !['preparing', 'stopping'].includes(status.state) && Date.parse(record.startedAt) < Date.parse(status.at);
      return { why: 'an update or restart is at work', pid: updater ? status.pid : null, takesOver };
    }
  }
  try {
    const txn = pendingTransaction(ws);
    if (txn && Number.isInteger(txn.pid) && running(txn.pid) && !lockHolderGone({ pid: txn.pid, birth: txn.birth ?? null })) return { why: 'an update or rollback is at work', pid: txn.pid, takesOver: false };
  } catch { /* no transaction to read */ }
  return null;
}

const ended = () => (requested ? 'asked to end' : stopAsked(ws, record.nonce) ? 'stopped by dodd stop' : null);

/** After a crash, while an update owns the dashboard: wait. Why this process has to end, or null to go on. */
async function waitForUpdate() {
  waiting = true;
  try {
    for (let update, told = false; !ended() && (update = atWork()); told = true) {
      if (update.takesOver) return update.why;
      if (!told) { own(`${update.why}; waiting for it`); tell({ waitingFor: update.why }); }
      await delay(1000);
    }
    return ended();
  } finally { waiting = false; if (record.waitingFor) tell({ waitingFor: null }); }
}

/** End what a dead launcher left, from the noted processes that still live; an updater among them is left alone. */
async function endLeft(tree) {
  if (!tree.size) return true;
  const rows = processSnapshot(), except = atWork()?.pid ?? null;
  const left = [...tree.values()].filter((row) => sameProcess(row, rows.get(row.pid)) && !(except && chainTo(row.pid, except, rows)));
  return !left.length || endTree(left[0], { seen: left, leader: runner, except, ask: (now) => now.filter((r) => !now.some((p) => p.pid === r.ppid)) });
}

const finish = async (code, why) => {
  own(`${why}; the background start is over`);
  try {
    dropClaim(ws, (r) => r.nonce === record.nonce);
    // A damaged claim of a stopped start goes too: that is how the stop knows that nothing comes back.
    if (stopAsked(ws, record.nonce) && claimUnread(ws)) fs.rmSync(backgroundFile(ws), { force: true });
  } catch { /* a dead runner's claim is stale anyway */ }
  process.exit(code);
};

/** End after a crash that is not restarted here, and leave the reason for `dodd status`. */
async function giveUp(code, why) {
  try { writeEnded(ws, Number(port), why); } catch (e) { own(`the reason could not be written for dodd status (${e.code ?? 'error'})`); }
  await finish(code, why);
}

/** Who has the port a restart could not take, as far as it says itself. */
async function portHolder() {
  const answer = await askDashboard(ws, Number(port)).catch(() => null);
  if (answer?.ours) return 'a dashboard of this workspace that this background start did not start';
  if (answer?.silent) return 'something that did not answer in time';
  return answer ? "another workspace's Dodd dashboard" : 'another program';
}

/** One run of the foreground start: { code, signal, error, readyFor (ms it answered, or null), tree (its processes) }. */
function run() {
  return new Promise((resolve) => {
    child = spawn(process.execPath, command, { cwd: ws, env: wholeEnv(), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const streams = [child.stdout, child.stderr].map((stream) => {
      const masker = lineMasker((line) => log.write(line), options);
      stream.on('data', masker.push);
      return masker;
    });
    const tree = new Map();
    let readyAt = null, over = false, probe = null, noting = null, wait = 500;
    const since = Date.now();
    let seen = '', lookedAt = 0;
    const note = (read) => {
      const signature = roleSignature(ws, since);
      try { read(); seen = signature; lookedAt = performance.now(); } catch { /* processes cannot be read */ }
    };
    const noteAgain = () => {
      if (lookDue({ signature: roleSignature(ws, since), seen, ageMs: performance.now() - lookedAt })) note(() => renewTree(tree, child.pid, runner));
      noting = setTimeout(noteAgain, CHECK_MS);
    };
    // Restarting needs a proof that the dashboard was up, and its processes: a crash can leave some behind.
    const look = async () => {
      const answer = await askDashboard(ws, Number(port), { timeoutMs: 30_000 }).catch(() => null);
      let mine = false;
      try { mine = !!answer?.ours && chainTo(answer.pid, child.pid, processSnapshot()); } catch { /* unproven */ }
      if (over) return;
      // Ever slower: a proof that never comes must not read the process list twice a second for good.
      if (!mine) { probe = setTimeout(look, wait = Math.min(wait * 1.2, 2000)); return; }
      readyAt = Date.now();
      // What comes up later hangs under these, and is found from them.
      note(() => noteTree(tree, child.pid, runner));
      own('dashboard ready');
      tell({ restarting: null, ready: true });
      // The supervisor can start a new dashboard at any time, and a crash leaves it behind.
      noting = setTimeout(noteAgain, CHECK_MS);
    };
    probe = setTimeout(look, 500);
    const settle = (code, signal, error = null) => {
      if (over) return;
      over = true;
      clearTimeout(probe);
      clearTimeout(noting);
      for (const masker of streams) masker.end();
      for (const stream of [child.stdout, child.stderr]) stream.destroy();
      resolve({ code: code ?? 1, signal, error, readyFor: readyAt === null ? null : Date.now() - readyAt, tree });
    };
    child.once('error', (e) => settle(1, null, e));
    child.once('exit', (code, signal) => {
      // 'close' waits for every holder of the pipes; a process that outlives the start must not keep the runner.
      const done = () => settle(code, signal);
      child.once('close', done);
      setTimeout(done, 2000);
    });
  });
}

let ready = false, restarts = 0;
for (;;) {
  const result = await run();
  await ending; // what the start brought up after the request ends too, and only then this process
  if (result.error) await (restarts ? giveUp : finish)(1, `the start could not run (${result.error.code ?? 'error'})`);
  // A restart that found the port taken (exit 2), or a dashboard of this workspace that it did not start
  // (exit 0, "already runs"). Neither is a stop in good order.
  const taken = restarts > 0 && result.readyFor === null && !ended() && await listening(Number(port));
  const holder = !taken ? null : await portHolder();
  if (taken && result.code === 0) result.code = 2;
  const exited = `the start exited with ${result.code === 1 && result.signal ? result.signal : result.code}`;
  // A crash can leave the dashboard's processes running; they hold the port. Only ones this run started end
  // here, before anything is waited for, so that they are gone however this process goes on.
  if (result.code !== 0 && !requested && !await endLeft(result.tree).catch(() => false)) {
    await giveUp(result.code, `${exited}, and what it left behind could not be ended; Dodd is not started again`);
  }
  if (result.readyFor !== null) ready = true;
  if (result.readyFor >= stableMs) restarts = 0;
  if (result.code !== 0 && ready && !ended()) {
    const why = await waitForUpdate();
    if (why) await (ended() ? finish : giveUp)(result.code, `${exited} (${why})`);
  }
  const next = afterExit({ code: result.code, ending: requested, stopped: stopAsked(ws, record.nonce), ready, taken: holder, restarts, waits });
  if (!next.restart && !next.gaveUp) await finish(result.code, next.why === 'the dashboard never came up' ? exited : `${exited} (${next.why})`);
  if (next.gaveUp) await giveUp(result.code, next.why);
  restarts++;
  own(`${exited}; restart ${restarts} of ${waits.length} in ${next.waitMs / 1000} s`);
  tell({ restarts, restarting: { n: restarts, of: waits.length } });
  waiting = true;
  // performance.now() cannot be set back, so a corrected clock does not stretch the wait.
  // An update that begins now is looked for too: its start gives a waiting runner only 20 s.
  for (let end = performance.now() + next.waitMs, n = 1; performance.now() < end && !ended() && !(n % 5 === 0 && atWork()); n++) await delay(Math.min(200, next.waitMs));
  waiting = false;
  const why = await waitForUpdate(); // an update can have begun meanwhile
  if (why) await (ended() ? finish : giveUp)(0, why);
}
