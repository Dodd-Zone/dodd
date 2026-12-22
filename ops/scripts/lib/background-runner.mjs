#!/usr/bin/env node
// The process behind `dodd start --background` (background.mjs explains the chain). It has no console and no
// parent to outlive; it owns the log and the claim, and ends when the foreground start it runs ends.
//
//   DODD_RUNNER_START='["<workspace>", "<port>", "<strategy>", "<dodd.mjs>", "start", ...]' node background-runner.mjs
//
// (Not in argv: on Windows it is started through ShellExecute, which cuts a long command line.)
// A console process started by a process without a console opens a window on Windows. So the child gets a
// hidden console (windowsHide), and everything below it shares that one.
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { takeLock } from '../../../packages/core-lib/src/locks.mjs';
import { EXIT_HELD, EXIT_NO_CLAIM, EXIT_NO_IDENTITY, EXIT_NO_LOG, START_MARK, backgroundFile, dropClaim, endTree, newRecord, ownRecord } from './background.mjs';
import { processSnapshot, sameProcess } from './dashboard-ownership.mjs';
import { lineMasker, secretValues } from './log-mask.mjs';
import { StartLog, logDirOf } from './start-log.mjs';

const [ws, port, strategy, ...command] = JSON.parse(process.env.DODD_RUNNER_START);
delete process.env.DODD_RUNNER_START; // not for what it starts
let runner;
try { runner = processSnapshot().get(process.pid); } catch { /* refused below */ }
if (!sameProcess(runner, runner)) process.exit(EXIT_NO_IDENTITY);

// Asked to end (kill, a shutdown): end what it started first. A closed terminal is not such a request.
// Before the claim and the child, so a request at any moment finds the handler: it runs once they are there.
let child = null, ending = null;
process.on('SIGHUP', () => {});
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.once(signal, () => {
    own(`${signal}: stopping`);
    // It can have ended by now, on the same request: what it started is still in this process group.
    const root = processSnapshot().get(child.pid) ?? { pid: child.pid, birth: 'ended', born: 0 };
    // `dodd start` waits for the launcher it ran: ask that one, or `dodd start` itself when there is none yet.
    const ask = (rows) => { const launcher = rows.filter((r) => r.ppid === child.pid); return launcher.length ? launcher : rows.filter((r) => r.pid === child.pid); };
    ending = endTree(root, { ask, graceMs: 10_000, leader: runner, seen: [root] }).catch(() => {});
  });
}

let log;
try { log = new StartLog(logDirOf(ws)); } catch { process.exit(EXIT_NO_LOG); }
const record = newRecord({ ws, port: Number(port), strategy, runner, nonce: crypto.randomUUID(), startedAt: new Date().toISOString() });
// Another workspace's claim here came with a copied folder: it holds nothing.
const isStale = (old) => !ownRecord(old, ws) || !sameProcess(old.runner, processSnapshot().get(old.runner.pid));
let taken;
try { taken = takeLock(backgroundFile(ws), record, { isStale }); } catch { process.exit(EXIT_NO_CLAIM); }
if (!taken.ok) process.exit(taken.holder ? EXIT_HELD : EXIT_NO_CLAIM);

const own = (line) => log.write(`[runner] ${line}`);
log.write(`${START_MARK}: port ${port}, strategy ${strategy}, runner pid ${process.pid}, node ${process.versions.node}`);
const options = { secrets: secretValues(process.env), roots: [[ws, '<workspace>']] };

child = spawn(process.execPath, command, { cwd: ws, env: process.env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
const streams = [child.stdout, child.stderr].map((stream) => {
  const masker = lineMasker((line) => log.write(line), options);
  stream.on('data', masker.push);
  return masker;
});
let over = false;
const finish = async (code, why) => {
  if (over) return;
  over = true;
  await ending; // what the start brought up after the request ends too, and only then this process
  for (const masker of streams) masker.end();
  own(`${why}; the background start is over`);
  try { dropClaim(ws, (r) => r.nonce === record.nonce); } catch { /* a dead runner's claim is stale anyway */ }
  process.exit(code);
};
child.once('error', (e) => finish(1, `the start could not run (${e.code ?? 'error'})`));
child.once('exit', (code, signal) => {
  // 'close' waits for every holder of the pipes; a process that outlives the start must not keep the runner.
  const ended = () => finish(code ?? 1, `the start exited with ${code ?? signal}`);
  child.once('close', ended);
  setTimeout(ended, 2000);
});
