import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { isMainModule } from '../../packages/core-lib/src/is-main.mjs';
import { killTree } from './lib/service-supervisor.mjs';

// Each suite gets a time limit. A suite that outlives it (one that printed "passed" and then
// never exited was seen once, spinning a core) has its process tree killed and fails, named.
// The slowest suite, pipeline, takes about 260 s on a loaded PC; the default is a few times that.
export const DEFAULT_SUITE_TIMEOUT_MS = 15 * 60_000;
/** The per-suite limit: DODD_SELFTEST_TIMEOUT_MS when it is a positive number, else the default. */
export function suiteTimeoutMs(env = process.env) {
  const v = Number(env.DODD_SELFTEST_TIMEOUT_MS);
  return Number.isFinite(v) && v > 0 ? v : DEFAULT_SUITE_TIMEOUT_MS;
}

/** Max suites running at once: bounded to avoid OS process/filesystem thrashing while keeping CPUs busy. */
export function suiteConcurrency(env = process.env) {
  const v = Number(env.DODD_SELFTEST_CONCURRENCY);
  if (Number.isInteger(v) && v > 0) return v;
  const cores = os.availableParallelism ? os.availableParallelism() : os.cpus().length;
  return Math.max(4, Math.min(6, cores));
}

// These suites use independent temporary trees and loopback ports. Keep them
// in one CI job so they share the checkout and install on a single runner.
// Ordered longest-first (LPT) so slow suites start immediately and do not sit at the tail.
// A plain name is a script beside this file, run with bare node. An object
// runs `node <args>` in `cwd` (relative to this folder), for a package's
// TypeScript self-test that needs its own node_modules (tsx).
const suites = [
  'pipeline.selftest.mjs',
  'upgrade-txn.selftest.mjs',
  'supervised-start.selftest.mjs',
  'pack-lock-write.selftest.mjs',
  'pack-provenance.selftest.mjs',
  'pack-install.selftest.mjs',
  'activation-acceptance.selftest.mjs',
  'pack-service-roles.selftest.mjs',
  '../../plugins/dodd/hooks/guard-relief.selftest.mjs',
  '../../packages/lessons/src/approval.selftest.mjs',
  'versions.selftest.mjs',
  'release-artifact.selftest.mjs',
  'release-fetch.selftest.mjs',
  'artifact-check.selftest.mjs',
  'start-dashboard.selftest.mjs',
  'packs.selftest.mjs',
  'supervised-mcp-role.selftest.mjs',
  'changelog-fragments.selftest.mjs',
  'update-transaction.selftest.mjs',
  '../../plugins/dodd/hooks/activation-guard.selftest.mjs',
  'conversion-preview.selftest.mjs',
  '../../plugins/dodd/hooks/knowledge-guard.selftest.mjs',
  'ci-parallel-selftests.selftest.mjs',
  'state-backup-hardening.selftest.mjs',
  {
    name: 'control-plane project grants selftest',
    cwd: '../../apps/control-plane',
    args: ['--conditions=react-server', '--import', 'tsx', 'scripts/project-grants.selftest.ts'],
  },
  { name: '@dodd/view-kit selftest', cwd: '../../packages/view-kit', args: ['src/kit.selftest.mjs'] },
  {
    name: 'control-plane project documents selftest',
    cwd: '../../apps/control-plane',
    args: ['--conditions=react-server', '--import', 'tsx', 'scripts/project-documents.selftest.ts'],
  },
  '../../plugins/dodd/hooks/pack-guard.selftest.mjs',
  {
    name: 'control-plane extra session homes selftest',
    cwd: '../../apps/control-plane',
    args: ['--conditions=react-server', '--import', 'tsx', 'scripts/sessions-extra-homes.selftest.ts'],
  },
  {
    name: 'control-plane proposals route selftest',
    cwd: '../../apps/control-plane',
    args: ['--conditions=react-server', '--import', 'tsx', 'scripts/proposals-route.selftest.ts'],
  },
  {
    name: 'control-plane investigations under Missions selftest',
    cwd: '../../apps/control-plane',
    args: ['--conditions=react-server', '--import', 'tsx', 'scripts/investigation-missions.selftest.ts'],
  },
  {
    name: 'control-plane session scope selftest',
    cwd: '../../apps/control-plane',
    args: ['--conditions=react-server', '--import', 'tsx', 'scripts/sessions-data.selftest.ts'],
  },
  {
    name: 'control-plane lesson approval selftest',
    cwd: '../../apps/control-plane',
    args: ['--conditions=react-server', '--import', 'tsx', 'scripts/lesson-approval.selftest.ts'],
  },
  { name: '@dodd/job-config pack gate selftest', cwd: '../../packages/job-config', args: ['--import', 'tsx', 'src/pack-gate.selftest.ts'] },
  '../../plugins/dodd/hooks/project-grant-guard.selftest.mjs',
  'changelog-release.selftest.mjs',
  { name: 'state-backup recovery selftest', cwd: '../../packages/tasks', args: ['--import', 'tsx', '../../ops/scripts/state-backup.selftest.mjs'] },
  { name: '@dodd/job-config pack identity selftest', cwd: '../../packages/job-config', args: ['--import', 'tsx', 'src/pack-identity.selftest.ts'] },
  { name: 'control-plane review destination selftest', cwd: '../../apps/control-plane', args: ['--import', 'tsx', 'scripts/review-index.selftest.ts'] },
  { name: '@dodd/roadmaps selftest', cwd: '../../packages/roadmaps', args: ['--import', 'tsx', 'src/selftest.ts'] },
  '../../packages/core-lib/src/outward-action.selftest.mjs',
  {
    name: 'control-plane knowledge approval selftest',
    cwd: '../../apps/control-plane',
    args: ['--conditions=react-server', '--import', 'tsx', 'scripts/knowledge-approval.selftest.ts'],
  },
  'dashboard-extension-stop.selftest.mjs',
  '../../packages/core-lib/src/pack-commands.selftest.mjs',
  { name: '@dodd/jobs pack fire selftest', cwd: '../../services/jobs', args: ['--import', 'tsx', 'src/pack-fire.selftest.ts'] },
  { name: 'control-plane lesson pending sources selftest', cwd: '../../apps/control-plane', args: ['--conditions=react-server', '--import', 'tsx', 'scripts/lessons-pending-sources.selftest.ts'] },
  { name: 'control-plane source reader selftest', cwd: '../../apps/control-plane', args: ['--import', 'tsx', 'scripts/source-reader.selftest.ts'] },
  { name: 'control-plane provider extensions selftest', cwd: '../../apps/control-plane', args: ['--conditions=react-server', '--import', 'tsx', 'scripts/provider-extensions.selftest.ts'] },
  'state-backup-safety.selftest.mjs',
  { name: '@dodd/job-config pack acceptance selftest', cwd: '../../packages/job-config', args: ['--import', 'tsx', 'src/pack-acceptance.selftest.ts'] },
  {
    name: 'control-plane activation route selftest',
    cwd: '../../apps/control-plane',
    args: ['--conditions=react-server', '--import', 'tsx', 'scripts/activation-route.selftest.ts'],
  },
  // Carbon groundwork (v0.50 design freeze): navigation, theme, base components, line diff.
  { name: 'control-plane page titles selftest', cwd: '../../apps/control-plane', args: ['--import', 'tsx', 'scripts/page-titles.selftest.ts'] },
  { name: 'control-plane plain problem selftest', cwd: '../../apps/control-plane', args: ['--import', 'tsx', 'scripts/plain-problem.selftest.ts'] },
  { name: 'control-plane single-key shortcuts selftest', cwd: '../../apps/control-plane', args: ['--import', 'tsx', 'scripts/shortcuts.selftest.ts'] },
  { name: 'control-plane Carbon components selftest', cwd: '../../apps/control-plane', args: ['--import', 'tsx', 'scripts/components.selftest.ts'] },
  { name: 'control-plane Today continuity selftest', cwd: '../../apps/control-plane', args: ['--import', 'tsx', 'scripts/today-continuity.selftest.ts'] },
  { name: 'control-plane task read selftest', cwd: '../../apps/control-plane', args: ['--import', 'tsx', 'scripts/tasks-views.selftest.ts'] },
  { name: 'control-plane final UI fixes selftest', cwd: '../../apps/control-plane', args: ['--import', 'tsx', 'scripts/final-ui-fixes.selftest.ts'] },
  '../../packages/core-lib/src/pack-contributions.selftest.mjs',
  { name: 'control-plane mission register selftest', cwd: '../../apps/control-plane', args: ['--import', 'tsx', 'scripts/mission-register.selftest.ts'] },
  { name: 'control-plane provider detail selftest', cwd: '../../apps/control-plane', args: ['--import', 'tsx', 'scripts/provider-detail.selftest.ts'] },
  { name: 'control-plane state kit selftest', cwd: '../../apps/control-plane', args: ['--import', 'tsx', 'scripts/state-kit.selftest.ts'] },
  { name: 'control-plane register + inspector v2 selftest', cwd: '../../apps/control-plane', args: ['--import', 'tsx', 'scripts/register-split.selftest.ts'] },
  { name: 'control-plane roadmap list selftest', cwd: '../../apps/control-plane', args: ['--import', 'tsx', 'scripts/roadmap-list.selftest.ts'] },
  '../parity/capabilities.selftest.mjs',
  { name: 'control-plane lessons and workstation selftest', cwd: '../../apps/control-plane', args: ['--import', 'tsx', 'scripts/lessons-workstation.selftest.ts'] },
  { name: 'control-plane 404 page selftest', cwd: '../../apps/control-plane', args: ['--import', 'tsx', 'scripts/not-found.selftest.ts'] },
  { name: 'control-plane mission inspector selftest', cwd: '../../apps/control-plane', args: ['--import', 'tsx', 'scripts/mission-inspector.selftest.ts'] },
  { name: 'control-plane review page selftest', cwd: '../../apps/control-plane', args: ['--import', 'tsx', 'scripts/review-view.selftest.ts'] },
  { name: 'control-plane weekly plan selftest', cwd: '../../apps/control-plane', args: ['--import', 'tsx', 'scripts/week-plan.selftest.ts'] },
  { name: 'control-plane detail history selftest', cwd: '../../apps/control-plane', args: ['--import', 'tsx', 'scripts/detail-param.selftest.ts'] },
  { name: 'control-plane page frame selftest', cwd: '../../apps/control-plane', args: ['--import', 'tsx', 'scripts/page-frame.selftest.ts'] },
  { name: 'control-plane Carbon theme selftest', cwd: '../../apps/control-plane', args: ['--import', 'tsx', 'scripts/theme.selftest.ts'] },
  { name: 'control-plane inbox selftest', cwd: '../../apps/control-plane', args: ['--import', 'tsx', 'scripts/inbox.selftest.ts'] },
  { name: 'control-plane old urls selftest', cwd: '../../apps/control-plane', args: ['--import', 'tsx', 'scripts/old-urls.selftest.ts'] },
  { name: 'control-plane inbound archive selftest', cwd: '../../apps/control-plane', args: ['--conditions=react-server', '--import', 'tsx', 'scripts/inbound-archive.selftest.ts'] },
  '../../packages/core-lib/src/pack-tools.selftest.mjs',
  { name: 'control-plane investigation register selftest', cwd: '../../apps/control-plane', args: ['--import', 'tsx', 'scripts/investigation-register.selftest.ts'] },
  { name: 'control-plane Carbon navigation selftest', cwd: '../../apps/control-plane', args: ['--import', 'tsx', 'scripts/nav.selftest.ts'] },
  { name: 'control-plane legacy redirects selftest', cwd: '../../apps/control-plane', args: ['--import', 'tsx', 'scripts/legacy-redirects.selftest.ts'] },
  { name: 'control-plane library frame selftest', cwd: '../../apps/control-plane', args: ['--import', 'tsx', 'scripts/library-frame.selftest.ts'] },
  { name: 'control-plane status tones selftest', cwd: '../../apps/control-plane', args: ['--import', 'tsx', 'scripts/status-tones.selftest.ts'] },
  { name: 'control-plane line diff selftest', cwd: '../../apps/control-plane', args: ['--import', 'tsx', 'scripts/line-diff.selftest.ts'] },
  { name: 'core-lib windows-process-tree selftest', cwd: '../..', args: ['--experimental-strip-types', '--test', 'packages/core-lib/src/windows-process-tree.selftest.ts'] },
  '../../packages/core-lib/src/pack-host.selftest.mjs',
  'pack-lock-plan.selftest.mjs',
  'ensure-native.selftest.mjs',
  '../../packages/core-lib/src/inbound-contract.selftest.mjs',
];
const here = fileURLToPath(new URL('.', import.meta.url));

/**
 * Run the suites concurrently (bounded by `concurrency`), each limited to `timeoutMs`.
 * Resolves to one { name, ok, code, timedOut, seconds } per suite in input order.
 * A suite path or cwd that is not absolute is relative to this folder.
 */
export async function runSuites(list, { timeoutMs = suiteTimeoutMs(), concurrency = suiteConcurrency(), stdio = 'inherit', log = console.log, error = console.error } = {}) {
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
    const name = typeof suite === 'string' ? suite : suite.name;
    const args = typeof suite === 'string' ? [path.resolve(here, suite)] : suite.args;
    const cwd = typeof suite === 'string' ? undefined : path.resolve(here, suite.cwd);
    // DODD_NO_BROWSER=1: no suite may open a browser tab or start a dashboard.
    // Its own process group off Windows, so killTree can stop its children too.
    const child = spawn(process.execPath, args, { cwd, stdio, windowsHide: true, detached: process.platform !== 'win32', env: { ...process.env, DODD_NO_BROWSER: '1' } });
    live.add(child);
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      error(`${name}: TIMED OUT after ${(timeoutMs / 1000).toFixed(0)} s: killing its process tree (pid ${child.pid}). A suite that printed "passed" above still fails. Set DODD_SELFTEST_TIMEOUT_MS to change the limit.`);
      killTree(child.pid);
    }, timeoutMs);
    child.once('error', (e) => {
      error(`${name}: ${e.message}`);
    });
    child.once('close', (code, signal) => {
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
export async function main(list = suites, { timeoutMs = suiteTimeoutMs(), concurrency = suiteConcurrency(), stdio = 'inherit', log = console.log, error = console.error } = {}) {
  let signal = null;
  const note = (name) => { signal ??= name; };
  process.once('SIGINT', note);
  process.once('SIGTERM', note);
  try {
    log(`ci-parallel-selftests: ${list.length} suites, concurrency ${concurrency}, ${(timeoutMs / 1000).toFixed(0)} s limit each`);
    const results = await runSuites(list, { timeoutMs, concurrency, stdio, log, error });
    const timedOut = results.filter((r) => r.timedOut).map((r) => r.name);
    if (timedOut.length) error(`ci-parallel-selftests: timed out (killed): ${timedOut.join(', ')}`);
    if (signal) {
      error(`ci-parallel-selftests: stopped by ${signal}`);
      return 128 + os.constants.signals[signal];
    }
    return results.some((r) => !r.ok) ? 1 : 0;
  } finally {
    process.off('SIGINT', note);
    process.off('SIGTERM', note);
  }
}

if (isMainModule(import.meta.url)) process.exitCode = await main();
