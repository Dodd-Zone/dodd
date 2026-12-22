#!/usr/bin/env node
// The process behind `dodd start --background` (background.mjs explains the chain). It has no console and no
// parent to outlive; it owns the log and the claim, and ends when the foreground start it runs ends.
//
//   node background-runner.mjs <workspace> <port> <strategy> <dodd.mjs> start ...
//
// A console process started by a process without a console opens a window on Windows. So the child gets a
// hidden console (windowsHide), and everything below it shares that one.
import crypto from 'node:crypto';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { takeLock } from '../../../packages/core-lib/src/locks.mjs';
import { readJson } from '../../../packages/core-lib/src/scheduler-lease.mjs';
import { EXIT_HELD, EXIT_NO_IDENTITY, START_MARK, backgroundFile, endTree, validRecord } from './background.mjs';
import { processSnapshot, sameProcess } from './dashboard-ownership.mjs';
import { lineMasker, secretValues } from './log-mask.mjs';
import { StartLog, logDirOf } from './start-log.mjs';

const [ws, port, strategy, ...command] = process.argv.slice(2);
let runner;
try { runner = processSnapshot().get(process.pid); } catch { /* refused below */ }
if (!sameProcess(runner, runner)) process.exit(EXIT_NO_IDENTITY);

const file = backgroundFile(ws);
const record = { schema: 1, kind: 'dodd-background', workspace: ws, port: Number(port), strategy, runner, nonce: crypto.randomUUID(), startedAt: new Date().toISOString() };
const taken = takeLock(file, record, { isStale: (old) => !validRecord(old) || !sameProcess(old.runner, processSnapshot().get(old.runner.pid)) });
if (!taken.ok) process.exit(EXIT_HELD);

const log = new StartLog(logDirOf(ws));
const own = (line) => log.write(`[runner] ${line}`);
log.write(`${START_MARK}: port ${port}, strategy ${strategy}, runner pid ${process.pid}, node ${process.versions.node}`);
const options = { secrets: secretValues(process.env), roots: [[ws, '<workspace>']] };

const child = spawn(process.execPath, command, { cwd: ws, env: process.env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
const streams = [child.stdout, child.stderr].map((stream) => {
  const masker = lineMasker((line) => log.write(line), options);
  stream.on('data', masker.push);
  return masker;
});
const finish = (code, why) => {
  for (const masker of streams) masker.end();
  own(`${why}; the background start is over`);
  try { if (readJson(file)?.nonce === record.nonce) fs.rmSync(file, { force: true }); } catch { /* a dead runner's claim is stale anyway */ }
  process.exit(code);
};
child.once('error', (e) => finish(1, `the start could not run (${e.code ?? 'error'})`));
child.once('exit', (code, signal) => {
  // 'close' waits for every holder of the pipes; a process that outlives the start must not keep the runner.
  const over = () => finish(code ?? 1, `the start exited with ${code ?? signal}`);
  child.once('close', over);
  setTimeout(over, 2000);
});
// Asked to end (kill, a shutdown): end what it started first. A closed terminal is not such a request.
process.on('SIGHUP', () => {});
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.once(signal, () => {
    own(`${signal}: stopping`);
    const root = processSnapshot().get(child.pid);
    // `dodd start` waits for the launcher it ran: ask that one, or `dodd start` itself when there is none yet.
    const ask = (rows) => { const launcher = rows.filter((r) => r.ppid === child.pid); return launcher.length ? launcher : rows.filter((r) => r.pid === child.pid); };
    if (root) endTree(root, { ask, graceMs: 10_000 }).catch(() => {});
  });
}
