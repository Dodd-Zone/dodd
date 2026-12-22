#!/usr/bin/env node
// Self-test for the per-suite time limit in ci-parallel-selftests.mjs: a suite that prints
// "passed" and then never exits (with a child of its own that never exits either) is killed,
// process tree and all, and fails by name; a passing and a failing suite keep their results.
// Also the run's exit code (130 on Ctrl-C) and run-scripts.mjs naming its failed scripts.
// Throwaway scripts under the OS temp folder; nothing else is started.
//
//   node ops/scripts/ci-parallel-selftests.selftest.mjs

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DEFAULT_SUITE_TIMEOUT_MS, main, runSuites, suiteConcurrency, suiteTimeoutMs } from './ci-parallel-selftests.mjs';
import { partEntries, runBatch } from './lib/parallel-runner.mjs';
import { buildPackageSuites, expandPackageSelftest } from './ci-parallel-packages.mjs';
import { isPidAlive } from './pack-services.mjs';
import { selftestEnv } from '../../packages/core-lib/src/test-env.mjs';

let passed = 0;
let failed = 0;
const check = (name, cond, detail = '') => {
  if (cond) passed += 1;
  else failed += 1;
  console.log(`${cond ? 'OK  ' : 'FAIL'} ${name}${!cond && detail ? `  (${String(detail).slice(0, 1500)})` : ''}`);
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'dodd-ci-parallel-'));
const put = (name, text) => { const f = path.join(TMP, name); fs.writeFileSync(f, text); return f; };
const grandPidFile = path.join(TMP, 'grandchild.pid');
try {
  check('the default limit is 15 minutes', DEFAULT_SUITE_TIMEOUT_MS === 15 * 60_000 && suiteTimeoutMs({}) === DEFAULT_SUITE_TIMEOUT_MS);
  check('DODD_SELFTEST_TIMEOUT_MS sets the limit; a non-number or zero keeps the default',
    suiteTimeoutMs({ DODD_SELFTEST_TIMEOUT_MS: '5000' }) === 5000 && suiteTimeoutMs({ DODD_SELFTEST_TIMEOUT_MS: 'soon' }) === DEFAULT_SUITE_TIMEOUT_MS &&
    suiteTimeoutMs({ DODD_SELFTEST_TIMEOUT_MS: '0' }) === DEFAULT_SUITE_TIMEOUT_MS);
  check('DODD_SELFTEST_CONCURRENCY sets the worker bound; invalid values keep the default',
    suiteConcurrency({}) >= 4 && suiteConcurrency({}) <= 6 &&
    suiteConcurrency({ DODD_SELFTEST_CONCURRENCY: '3' }) === 3 &&
    suiteConcurrency({ DODD_SELFTEST_CONCURRENCY: '0' }) === suiteConcurrency({}) &&
    suiteConcurrency({ DODD_SELFTEST_CONCURRENCY: '1.5' }) === suiteConcurrency({}));

  // A session's DODD_* switches never reach a suite: not from the pool, not from run-scripts.mjs.
  const probe = put('probe.mjs', "import fs from 'node:fs';\nfs.writeFileSync(process.argv[2] ?? process.env.PROBE_OUT, JSON.stringify(Object.keys(process.env).filter((k) => /^(DODD|JARVIS)_/i.test(k)).sort()));\n");
  const switches = { DODD_HOME: TMP, DODD_LESSONS_TOOL: '0', DODD_PRESENCE: '0', JARVIS_HOME: TMP, DODD_SELFTEST_TIMEOUT_MS: '60000' };
  const kept = selftestEnv({ ...switches, PATH: 'p', dodd_lessons: '0' }, { DODD_HOME: 'fixture' });
  check('selftestEnv drops DODD_* and JARVIS_* switches in any letter case, keeps the test settings and the rest, and adds the extras',
    JSON.stringify(kept) === JSON.stringify({ DODD_SELFTEST_TIMEOUT_MS: '60000', PATH: 'p', DODD_HOME: 'fixture' }), JSON.stringify(kept));
  const savedEnv = Object.fromEntries(Object.keys(switches).map((k) => [k, process.env[k]]));
  Object.assign(process.env, switches);
  try {
    const seen = path.join(TMP, 'probe-pool.json');
    await runSuites([{ name: 'probe', args: [probe, seen], env: { DODD_FIXTURE: '1' } }], { baseDir: TMP, stdio: 'ignore', log: () => {}, error: () => {} });
    check("the pool starts a suite without the caller's switches, with the entry's own variables",
      fs.readFileSync(seen, 'utf8') === JSON.stringify(['DODD_FIXTURE', 'DODD_NO_BROWSER', 'DODD_SELFTEST_TIMEOUT_MS']), fs.readFileSync(seen, 'utf8'));
    const seenByScripts = path.join(TMP, 'probe-scripts.json');
    const rs = spawnSync(process.execPath, [path.join(HERE, 'run-scripts.mjs'), 'probe.mjs'], { cwd: TMP, encoding: 'utf8', env: { ...process.env, PROBE_OUT: seenByScripts } });
    check("run-scripts.mjs starts a script without the caller's switches",
      rs.status === 0 && fs.readFileSync(seenByScripts, 'utf8') === JSON.stringify(['DODD_NO_BROWSER', 'DODD_SELFTEST_TIMEOUT_MS']), rs.stdout + rs.stderr);
  } finally {
    for (const [k, v] of Object.entries(savedEnv)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }

  const ok = put('ok.mjs', "console.log('ok suite passed');\n");
  const bad = put('bad.mjs', "console.log('bad suite failed');\nprocess.exit(3);\n");
  // Prints "passed", starts a child that never exits, then never exits itself.
  const hang = put('hang.mjs', [
    "import { spawn } from 'node:child_process';",
    "import fs from 'node:fs';",
    // detached on Windows: out of node's job object, so only a tree kill (taskkill /T) can reach it.
    "const kid = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', detached: process.platform === 'win32' });",
    `fs.writeFileSync(${JSON.stringify(grandPidFile)}, String(kid.pid));`,
    "console.log('hang suite passed');",
    'setInterval(() => {}, 1000);',
  ].join('\n') + '\n');

  const logs = [];
  const errors = [];
  const started = Date.now();
  const results = await runSuites([
    { name: 'ok suite', cwd: TMP, args: [ok] },
    { name: 'bad suite', cwd: TMP, args: [bad] },
    { name: 'hang suite', cwd: TMP, args: [hang] },
  ], { timeoutMs: 3000, stdio: 'ignore', log: (m) => logs.push(m), error: (m) => errors.push(m) });
  const elapsed = Date.now() - started;
  const by = Object.fromEntries(results.map((r) => [r.name, r]));
  check('a passing suite passes, not timed out', by['ok suite']?.ok === true && by['ok suite'].timedOut === false, JSON.stringify(by['ok suite']));
  check('a failing suite fails with its exit code, not timed out', by['bad suite']?.ok === false && by['bad suite'].code === 3 && by['bad suite'].timedOut === false, JSON.stringify(by['bad suite']));
  check('a suite that never exits is stopped at the limit and fails as timed out', by['hang suite']?.ok === false && by['hang suite'].timedOut === true, JSON.stringify(by['hang suite']));
  check('the run ends soon after the limit, not when the hung suite would', elapsed < 30_000, `${elapsed} ms`);
  check('the timeout message names the suite and the limit', errors.some((m) => /^hang suite: TIMED OUT after 3 s: killing its process tree/.test(m)), errors.join('\n'));
  check('the summary line says timed out for it, an exit code for the others',
    logs.some((m) => /^hang suite: [\d.]+s \(timed out\)$/.test(m)) && logs.some((m) => /^bad suite: [\d.]+s \(exit 3\)$/.test(m)), logs.join('\n'));
  const grand = Number(fs.readFileSync(grandPidFile, 'utf8'));
  // An entry's own limit shortens the pool's, and the message names the shorter one.
  const capIdle = put('capIdle.mjs', 'setInterval(() => {}, 1000);\n');
  const capErrors = [];
  const capStart = Date.now();
  const savedLimit = process.env.DODD_SELFTEST_TIMEOUT_MS;
  delete process.env.DODD_SELFTEST_TIMEOUT_MS;
  const [capped] = await runSuites([{ name: 'capped suite', cwd: TMP, args: [capIdle], timeoutMs: 1000 }], { timeoutMs: 60_000, stdio: 'ignore', log: () => {}, error: (m) => capErrors.push(m) });
  // Set, DODD_SELFTEST_TIMEOUT_MS decides instead of the entry's own limit, in either direction.
  const upErrors = [];
  process.env.DODD_SELFTEST_TIMEOUT_MS = '3000';
  const [raised] = await runSuites([{ name: 'raised suite', cwd: TMP, args: [capIdle], timeoutMs: 1000 }], { stdio: 'ignore', log: () => {}, error: (m) => upErrors.push(m) });
  if (savedLimit === undefined) delete process.env.DODD_SELFTEST_TIMEOUT_MS; else process.env.DODD_SELFTEST_TIMEOUT_MS = savedLimit;
  check('DODD_SELFTEST_TIMEOUT_MS overrides an entry\'s own shorter limit: it stops at the variable, and the message says what applied', raised.timedOut === true && raised.seconds >= 2.5 && upErrors.some((m) => /^raised suite: TIMED OUT after 3 s:/.test(m)), `${raised.seconds}s: ${upErrors.join(' | ')}`);
  check('the message of an entry-limited stop says the variable overrides it', capErrors.some((m) => /TIMED OUT after 1 s: .*1 s is this suite's own limit; the variable overrides it/.test(m)), capErrors.join(' | '));
  check('a suite with its own limit is stopped at it, not at the pool limit, and the message says so', capped.timedOut === true && Date.now() - capStart < 30_000 && capErrors.some((m) => /^capped suite: TIMED OUT after 1 s:/.test(m)), `${Date.now() - capStart} ms: ${capErrors.join(' | ')}`);
  const treeReport = errors.join('\n');
  check('the timeout report lists the processes still running: the suite and its child', /hang suite: still running at the limit/.test(treeReport) && new RegExp(`pid ${grand} parent`).test(treeReport), treeReport);
  let gone = false;
  for (let i = 0; i < 40 && !gone; i++) {
    gone = !isPidAlive(grand);
    if (!gone) await sleep(250);
  }
  check('the hung suite\'s own child is killed with it (the whole tree)', grand > 0 && gone, `pid ${grand}`);
  if (!gone) try { process.kill(grand, 'SIGKILL'); } catch { /* gone */ }

  // Bounded pool respects concurrency and preserves result order.
  const activeFile = path.join(TMP, 'active.log');
  const step = put('step.mjs', [
    "import fs from 'node:fs';",
    `const log = ${JSON.stringify(activeFile)};`,
    "const id = process.argv[2];",
    "fs.appendFileSync(log, `+${id}\\n`);",
    "setTimeout(() => { fs.appendFileSync(log, `-${id}\\n`); }, 120);",
  ].join('\n') + '\n');
  const bounded = await runSuites(
    ['s0', 's1', 's2', 's3'].map((id) => ({ name: id, cwd: TMP, args: [step, id] })),
    { timeoutMs: 10_000, concurrency: 2, stdio: 'ignore', log: () => {}, error: () => {} },
  );
  let cur = 0;
  let peak = 0;
  for (const line of fs.readFileSync(activeFile, 'utf8').trim().split(/\r?\n/)) {
    cur += line.startsWith('+') ? 1 : -1;
    if (cur > peak) peak = cur;
  }
  check('bounded pool caps concurrency and preserves input result order',
    peak <= 2 && bounded.map((r) => r.name).join(',') === 's0,s1,s2,s3' && bounded.every((r) => r.ok),
    `peak=${peak} order=${bounded.map((r) => r.name).join(',')}`);

  // The exit code: 0 all passed, 1 a suite failed, 130 Ctrl-C (SIGINT stops the running suites).
  const quiet = { timeoutMs: 10_000, stdio: 'ignore', log: () => {}, error: () => {} };
  check('main: every suite passing exits 0', await main([{ name: 'ok', cwd: TMP, args: [ok] }], quiet) === 0);
  check('main: a failing suite exits 1', await main([{ name: 'ok', cwd: TMP, args: [ok] }, { name: 'bad', cwd: TMP, args: [bad] }], quiet) === 1);
  const idle = put('idle.mjs', 'setInterval(() => {}, 1000);\n');
  const interruptedAt = Date.now();
  setTimeout(() => process.emit('SIGINT', 'SIGINT'), 500);
  const interrupted = await main([{ name: 'idle', cwd: TMP, args: [idle] }], quiet);
  check('main: Ctrl-C stops the run and exits 130, not 1', interrupted === 130 && Date.now() - interruptedAt < 9_000, `exit ${interrupted} after ${Date.now() - interruptedAt} ms`);

  // run-scripts.mjs names the failed scripts in its final summary line.
  const rs = spawnSync(process.execPath, [path.join(HERE, 'run-scripts.mjs'), ok, bad], { encoding: 'utf8', windowsHide: true });
  const summary = rs.stderr.split(/\r?\n/).find((l) => l.startsWith('run-scripts: ')) ?? '';
  check('run-scripts: the final summary names the failed script, not the passing one', rs.status === 1 && summary.includes('1/2 passed, 1 failed') && summary.endsWith(`: ${bad}`) && !summary.includes(ok), `${rs.status} ${summary}`);

  // partEntries flattens --part scripts cleanly and runBatch reports failed suite names.
  const parts = partEntries('demo.selftest.mjs', [2, 1]);
  check('partEntries expands each part into an explicit --part entry',
    parts.length === 2 && parts[0].name === 'demo.selftest.mjs --part 2' && parts[0].args.join(' ') === 'demo.selftest.mjs --part 2' && parts[1].args.join(' ') === 'demo.selftest.mjs --part 1');
  const batchErrs = [];
  const batchCode = await runBatch([{ name: 'ok-one', cwd: TMP, args: [ok] }, { name: 'bad-one', cwd: TMP, args: [bad] }], {
    label: 'test-batch', baseDir: TMP, timeoutMs: 10_000, stdio: 'ignore', log: () => {}, error: (m) => batchErrs.push(m),
  });
  check('runBatch fails with exit 1 and names the failing suite', batchCode === 1 && batchErrs.some((m) => m.includes('test-batch: failed (1/2): bad-one')), batchErrs.join(' | '));

  // ci-parallel-packages flattens package.json selftests without dropping files.
  const pkgSuites = buildPackageSuites();
  const tasksExpanded = expandPackageSelftest('packages/tasks');
  check('ci-parallel-packages expands every package selftest script',
    pkgSuites.length >= 30 && tasksExpanded.length >= 10 && tasksExpanded.every((s) => s.args.includes('--import') && s.args.includes('tsx')),
    `total=${pkgSuites.length} tasks=${tasksExpanded.length}`);

  // The default (prefixed, piped) output path: a suite that exits but leaves a
  // descendant holding its stdout must not hold the run, and a hung suite with such
  // a descendant must still end at its limit. Partial last lines are flushed.
  {
    const leakPid = path.join(TMP, 'leak.pid');
    const leaky = put('leaky.mjs', `import { spawn } from 'node:child_process'; import fs from 'node:fs';
const c = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)'], { stdio: 'inherit', detached: true });
fs.writeFileSync(${JSON.stringify(leakPid)}, String(c.pid)); c.unref();
process.stdout.write('leaky done without newline');\n`);
    const hungPid = path.join(TMP, 'hung.pid');
    const hung = put('hung.mjs', `import { spawn } from 'node:child_process'; import fs from 'node:fs';
const c = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)'], { stdio: 'inherit', detached: true });
fs.writeFileSync(${JSON.stringify(hungPid)}, String(c.pid));
setInterval(() => {}, 1000);\n`);
    const t0 = Date.now();
    const [leak] = await runSuites([leaky], { timeoutMs: 20_000, concurrency: 1, log: () => {}, error: () => {} });
    const leakSeconds = (Date.now() - t0) / 1000;
    check('a suite that exits leaving a descendant on its output passes within the pipe grace', leak.ok && leakSeconds < 10, `ok=${leak.ok} ${leakSeconds}s`);
    const t1 = Date.now();
    const [stuck] = await runSuites([hung], { timeoutMs: 3_000, concurrency: 1, log: () => {}, error: () => {} });
    const stuckSeconds = (Date.now() - t1) / 1000;
    check('a hung suite whose descendant holds its output still ends at the limit', stuck.timedOut && !stuck.ok && stuckSeconds < 10, `timedOut=${stuck.timedOut} ${stuckSeconds}s`);
    for (const f of [leakPid, hungPid]) {
      try { const pid = Number(fs.readFileSync(f, 'utf8')); if (isPidAlive(pid)) process.kill(pid); } catch {}
    }
  }

  const emptyErrs = [];
  const emptyCode = await runBatch([], { label: 'test-empty', log: () => {}, error: (m) => emptyErrs.push(m) });
  check('runBatch refuses an empty suite list', emptyCode === 1 && emptyErrs.some((m) => m.includes('no suites')), emptyErrs.join(' | '));

  // Every --part a runner schedules must match the parts the script itself fans out to
  // when run whole; otherwise a new part runs locally but never in CI (or a runner
  // schedules a part that runs zero checks and passes).
  const scheduled = new Map();
  for (const runner of ['ci-parallel-selftests.mjs', 'ci-parallel-dashboard-scripts.mjs']) {
    const text = fs.readFileSync(path.join(HERE, runner), 'utf8');
    for (const m of text.matchAll(/partEntries\('([^']+)',\s*\[([^\]]*)\]/g)) {
      const set = scheduled.get(m[1]) ?? new Set();
      for (const p of m[2].split(',').map((x) => x.trim()).filter(Boolean)) set.add(p);
      scheduled.set(m[1], set);
    }
  }
  check('the runners schedule --part entries for the multi-part scripts', scheduled.size >= 7, [...scheduled.keys()].join(' '));
  for (const [script, set] of scheduled) {
    const text = fs.readFileSync(path.join(HERE, script), 'utf8');
    const own = /(?:const parts = |Promise\.all\()\[((?:\s*['"]\d+['"],?)+)\s*\]/.exec(text);
    const parts = own ? [...own[1].matchAll(/\d+/g)].map((x) => x[0]) : [];
    const want = [...parts].sort().join(',');
    const got = [...set].sort().join(',');
    check(`${script}: the runners schedule exactly its own parts`, parts.length > 0 && want === got, `script=${want || 'none found'} runners=${got}`);
  }
} finally {
  try { fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch (e) { console.log(`warning: could not remove ${TMP}: ${e.code}`); }
}

console.log(`\nci-parallel-selftests selftest: ${passed}/${passed + failed} passed`);
process.exit(failed ? 1 : 0);
