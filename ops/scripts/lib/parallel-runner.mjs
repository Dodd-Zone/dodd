// Shared bounded worker-pool runner for CI selftest batches.
// Keeps zero suite path literals here so ci-select.selftest.mjs's import guard
// inspects each batch manifest independently under its own CI_GROUPS gate.
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { windowsPowerShell } from '../../../packages/core-lib/src/program-paths.mjs';
import { selftestEnv } from '../../../packages/core-lib/src/test-env.mjs';
import { killTree } from './service-supervisor.mjs';

export const DEFAULT_SUITE_TIMEOUT_MS = 15 * 60_000;

/** The per-suite limit: DODD_SELFTEST_TIMEOUT_MS when it is a positive number, else the default. */
export function suiteTimeoutMs(env = process.env) {
  const v = Number(env.DODD_SELFTEST_TIMEOUT_MS);
  return Number.isFinite(v) && v > 0 ? v : DEFAULT_SUITE_TIMEOUT_MS;
}

/**
 * The processes still running under `pid` (itself included), one line each: pid, parent, age, command.
 * Taken just before a timed-out suite is killed, so the log names the process that never returned.
 */
export function describeTree(pid, { run = spawnSync } = {}) {
  const win = process.platform === 'win32';
  const r = win
    ? run(windowsPowerShell(), ['-NoProfile', '-Command', 'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId) $($_.ParentProcessId) - $($_.Name) $($_.CommandLine)" }'], { encoding: 'utf8', timeout: 15_000, windowsHide: true })
    : run('ps', ['-eo', 'pid=,ppid=,etimes=,args='], { encoding: 'utf8', timeout: 10_000 });
  const rows = String(r.stdout ?? '').split(/\r?\n/).map((l) => /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/.exec(l)).filter(Boolean)
    .map((m) => ({ pid: Number(m[1]), ppid: Number(m[2]), age: m[3], cmd: m[4] }));
  const keep = new Set([pid]);
  for (let grew = true; grew;) { grew = false; for (const p of rows) if (!keep.has(p.pid) && keep.has(p.ppid)) { keep.add(p.pid); grew = true; } }
  return rows.filter((p) => keep.has(p.pid)).map((p) => `  pid ${p.pid} parent ${p.ppid} age ${p.age === '-' ? '?' : `${p.age} s`}: ${p.cmd.slice(0, 220)}`);
}

/** Max suites running at once: bounded to avoid OS process/filesystem thrashing while keeping CPUs busy. */
/** After a suite exits, how long its piped output may stay open (a leaked descendant). */
export const PIPE_GRACE_MS = 2_000;

export function suiteConcurrency(env = process.env, { max = 6 } = {}) {
  const v = Number(env.DODD_SELFTEST_CONCURRENCY);
  if (Number.isInteger(v) && v > 0) return v;
  const cores = os.availableParallelism ? os.availableParallelism() : os.cpus().length;
  return Math.max(4, Math.min(max, cores));
}

/**
 * Expand a `--part`-capable script into individual pool entries so the parent pool
 * controls total process concurrency without nested oversubscription.
 */
export function partEntries(script, parts, { cwd, timeoutMs } = {}) {
  return parts.map((p) => ({
    name: `${script} --part ${p}`,
    ...(cwd ? { cwd } : {}),
    ...(timeoutMs ? { timeoutMs } : {}),
    args: [script, '--part', String(p)],
  }));
}

/**
 * Run `list` concurrently (bounded by `concurrency`), each limited to `timeoutMs`.
 * Resolves to one { name, ok, code, timedOut, seconds } per suite in input order.
 * A plain string or relative `cwd` / first script arg is resolved against `baseDir`.
 * An entry's own `timeoutMs` shortens the limit (a suite known to end in seconds fails fast) unless
 * DODD_SELFTEST_TIMEOUT_MS is set, which then decides, up or down.
 */
export async function runSuites(
  list,
  {
    baseDir = process.cwd(),
    timeoutMs = suiteTimeoutMs(),
    concurrency = suiteConcurrency(),
    stdio = 'inherit',
    log = console.log,
    error = console.error,
  } = {},
) {
  const live = new Set();
  let stopped = false;
  const stopAll = () => {
    stopped = true;
    for (const child of live) killTree(child.pid);
  };
  process.once('SIGINT', stopAll);
  process.once('SIGTERM', stopAll);
  const runOne = (suite) => new Promise((resolve) => {
    const started = Date.now();
    // An entry's own limit shortens the pool's, unless DODD_SELFTEST_TIMEOUT_MS is set: then that, up or down.
    const ownMs = typeof suite === 'object' && suite.timeoutMs > 0 ? suite.timeoutMs : 0;
    const capped = ownMs > 0 && ownMs < timeoutMs && !(Number(process.env.DODD_SELFTEST_TIMEOUT_MS) > 0);
    const limitMs = capped ? ownMs : timeoutMs;
    const name = typeof suite === 'string' ? suite : suite.name;
    let args;
    let cwd;
    if (typeof suite === 'string') {
      args = [path.resolve(baseDir, suite)];
      cwd = undefined;
    } else {
      cwd = suite.cwd ? path.resolve(baseDir, suite.cwd) : undefined;
      args = suite.cwd
        ? suite.args
        : [path.resolve(baseDir, suite.args[0]), ...suite.args.slice(1)];
    }
    // selftestEnv: the caller's DODD_* switches never reach a suite.
    // DODD_NO_BROWSER=1: no suite may open a browser tab or start a dashboard.
    // Its own process group off Windows, so killTree can stop its children too.
    const env = { ...selftestEnv(), ...(typeof suite === 'object' && suite.env ? suite.env : null), DODD_NO_BROWSER: '1' };
    // 'inherit' means: to this console, each line prefixed with the suite's name, so
    // the output of suites running at the same time stays attributable.
    const prefixed = stdio === 'inherit';
    const child = spawn(process.execPath, args, {
      cwd,
      stdio: prefixed ? ['ignore', 'pipe', 'pipe'] : stdio,
      windowsHide: true,
      detached: process.platform !== 'win32',
      env,
    });
    const flushers = [];
    if (prefixed) {
      for (const [from, to] of [[child.stdout, process.stdout], [child.stderr, process.stderr]]) {
        let rest = '';
        from.setEncoding('utf8');
        from.on('data', (chunk) => {
          const lines = (rest + chunk).split('\n');
          rest = lines.pop();
          if (lines.length) to.write(lines.map((l) => `[${name}] ${l}\n`).join(''));
        });
        flushers.push(() => { if (rest) to.write(`[${name}] ${rest}\n`); rest = ''; });
      }
    }
    live.add(child);
    // With piped output, 'close' waits for every process holding the pipes. A suite
    // that exits but leaves a descendant on its stdout must not hold the run (or
    // escape the time limit): drop the pipes after a short grace once it exits,
    // and at once when it times out.
    const releasePipes = () => { child.stdout?.destroy(); child.stderr?.destroy(); };
    if (prefixed) child.once('exit', () => { setTimeout(releasePipes, PIPE_GRACE_MS).unref(); });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      error(`${name}: TIMED OUT after ${(limitMs / 1000).toFixed(0)} s: killing its process tree (pid ${child.pid}). A suite that printed "passed" above still fails. Set DODD_SELFTEST_TIMEOUT_MS to change the limit${capped ? ` (${(limitMs / 1000).toFixed(0)} s is this suite's own limit; the variable overrides it, up or down)` : ''}.`);
      let tree = [];
      try { tree = describeTree(child.pid); } catch { /* the stop matters more than the report */ }
      error(`${name}: still running at the limit (${tree.length ? 'process tree' : 'no process tree available'}):${tree.length ? `\n${tree.join('\n')}` : ''}`);
      killTree(child.pid);
      releasePipes();
    }, limitMs);
    child.once('error', (e) => {
      error(`${name}: ${e.message}`);
    });
    child.once('close', (code, signal) => {
      for (const flush of flushers) flush();
      clearTimeout(timer);
      live.delete(child);
      const seconds = (Date.now() - started) / 1000;
      log(`${name}: ${seconds.toFixed(1)}s (${timedOut ? 'timed out' : `exit ${code ?? signal ?? 'unavailable'}`})`);
      resolve({ name, ok: code === 0 && !timedOut, code, timedOut, seconds });
    });
  });
  try {
    const results = new Array(list.length);
    const workers = Math.min(Math.max(1, concurrency), list.length);
    let next = 0;
    await Promise.all(Array.from({ length: workers }, async () => {
      while (!stopped) {
        const idx = next++;
        if (idx >= list.length) break;
        results[idx] = await runOne(list[idx]);
      }
    }));
    return results.map((r, i) => r ?? {
      name: typeof list[i] === 'string' ? list[i] : list[i].name,
      ok: false,
      code: null,
      timedOut: false,
      seconds: 0,
    });
  } finally {
    process.off('SIGINT', stopAll);
    process.off('SIGTERM', stopAll);
  }
}

/**
 * Run `list` and return the exit code: 0 when every suite passed, 1 when one failed, and
 * 128 + the signal number when Ctrl-C (SIGINT, 130) or SIGTERM (143) stopped the run.
 */
export async function runBatch(
  list,
  {
    label = 'ci-parallel-selftests',
    baseDir = process.cwd(),
    timeoutMs = suiteTimeoutMs(),
    concurrency = suiteConcurrency(),
    stdio = 'inherit',
    log = console.log,
    error = console.error,
  } = {},
) {
  let signal = null;
  const note = (name) => { signal ??= name; };
  process.once('SIGINT', note);
  process.once('SIGTERM', note);
  try {
    if (!list.length) {
      error(`${label}: no suites to run`);
      return 1;
    }
    log(`${label}: ${list.length} suites, concurrency ${concurrency}, ${(timeoutMs / 1000).toFixed(0)} s limit each`);
    const results = await runSuites(list, { baseDir, timeoutMs, concurrency, stdio, log, error });
    const timedOut = results.filter((r) => r.timedOut).map((r) => r.name);
    if (timedOut.length) error(`${label}: timed out (killed): ${timedOut.join(', ')}`);
    const failed = results.filter((r) => !r.ok).map((r) => r.name);
    if (failed.length && !signal) error(`${label}: failed (${failed.length}/${results.length}): ${failed.join(', ')}`);
    if (signal) {
      error(`${label}: stopped by ${signal}`);
      return 128 + os.constants.signals[signal];
    }
    return failed.length ? 1 : 0;
  } finally {
    process.off('SIGINT', note);
    process.off('SIGTERM', note);
  }
}
