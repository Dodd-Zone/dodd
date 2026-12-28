// Bounded parallel runner for the `scripts`-gated selftests in CI's `checks` job
// (runs on Node 24 and 26). migrations.selftest.mjs stays standalone in ci.yml
// because ci-select.selftest.mjs pins its direct command.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMainModule } from '../../packages/core-lib/src/is-main.mjs';
import { runChosen } from './lib/ci-skip.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));

// Longest-first (LPT) order.
export const SUITES = [
  'pack-services.selftest.mjs',
  'council-status.selftest.mjs',
  'council-scan.selftest.mjs',
  'council-gate.selftest.mjs',
  'council-queue-reporter.selftest.mjs',
  'council-round.selftest.mjs',
  'council-carry.selftest.mjs',
  'council-small.selftest.mjs',
  'council-report.selftest.mjs',
  'ci-summary.selftest.mjs',
  'ci-tests.selftest.mjs',
  'attach.selftest.mjs',
  'child-needs.selftest.mjs', 'child-process.selftest.mjs',
  'agent-integration-fixture.selftest.mjs',
  'state-inventory.selftest.mjs',
  'agent-integration-shim.selftest.mjs',
  'claude-sync.selftest.mjs',
  'user-files.selftest.mjs',
  'statusline.selftest.mjs',
  'review-tier.selftest.mjs',
  'review-gate.selftest.mjs',
  'evidence.selftest.mjs',
];

if (isMainModule(import.meta.url)) {
  process.exitCode = await runChosen(SUITES, {
    label: 'ci-parallel-checks-scripts',
    baseDir: HERE,
  });
}
