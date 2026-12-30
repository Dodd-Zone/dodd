// Bounded parallel runner for the `scripts`-gated ops selftests in CI's
// `checks-dashboard-scripts` job. Flattens `--part` suites (`release`, `publish-release`)
// directly into the pool to avoid nested process oversubscription.
// ci-local.selftest.mjs stays standalone in ci.yml (pinned by itself).
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMainModule } from '../../packages/core-lib/src/is-main.mjs';
import { runChosen } from './lib/ci-skip.mjs';
import { partEntries, suiteConcurrency } from './lib/parallel-runner.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));

// Longest-first (LPT) order.
export const SUITES = [
  'dodd.selftest.mjs',
  'stock-launch-port.selftest.mjs',
  'stop-running.selftest.mjs',
  'background-start.selftest.mjs',
  'launcher-ownership.selftest.mjs',
  ...partEntries('release.selftest.mjs', [1, 2, 3, 4, 5]),
  ...partEntries('publish-release.selftest.mjs', [1, 2, 3]),
  'release-workflow.selftest.mjs',
  'next-project.selftest.mjs',
  'scheduler-lease.selftest.mjs',
  'doctor-install.selftest.mjs',
  'setup.selftest.mjs',
  'codex-sync.selftest.mjs',
  'agy-sync.selftest.mjs',
  'doctor-dashboard.selftest.mjs',
  'gh-release.selftest.mjs',
  'mcp-status.selftest.mjs',
  'jira-markdown.selftest.mjs',
];

if (isMainModule(import.meta.url)) {
  process.exitCode = await runChosen(SUITES, {
    label: 'ci-parallel-dashboard-scripts',
    baseDir: HERE,
    concurrency: suiteConcurrency(process.env, { max: 8 }),
  });
}
