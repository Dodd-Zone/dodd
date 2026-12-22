import { fileURLToPath } from 'node:url';
import { isMainModule } from '../../packages/core-lib/src/is-main.mjs';
import {
  DEFAULT_SUITE_TIMEOUT_MS,
  partEntries,
  runBatch,
  runSuites as runPoolSuites,
  suiteConcurrency,
  suiteTimeoutMs,
} from './lib/parallel-runner.mjs';

export { DEFAULT_SUITE_TIMEOUT_MS, suiteConcurrency, suiteTimeoutMs };

// These suites use independent temporary trees and loopback ports. Keep them
// in one CI job so they share the checkout and install on a single runner.
// Ordered longest-first (LPT) so slow suites start immediately and do not sit at the tail.
// Multi-part scripts are flattened via partEntries() so the pool bounds total processes
// without nested oversubscription.
// A plain name is a script beside this file, run with bare node. An object
// runs `node <args>` in `cwd` (relative to this folder), for a package's
// TypeScript self-test that needs its own node_modules (tsx).
const suites = [
  // Heaviest flattened --part items first (ordered by measured solo part time).
  // Part 4 ends in 26-42 s on a runner; it hung to the 15 minute limit three times, so it gets 5 minutes.
  ...partEntries('upgrade-txn.selftest.mjs', [4], { timeoutMs: 5 * 60_000 }),
  ...partEntries('upgrade-txn.selftest.mjs', [2, 1]),
  ...partEntries('pipeline.selftest.mjs', [4, 3, 5, 2, 1]),
  'pack-lock-write.selftest.mjs',
  'pack-batch.selftest.mjs',
  'pack-provenance.selftest.mjs',
  'pack-install.selftest.mjs',
  ...partEntries('supervised-start.selftest.mjs', [3, 2, 1]),
  '../../plugins/dodd/hooks/guard-relief.selftest.mjs',
  ...partEntries('train.selftest.mjs', [2, 1, 3]),
  '../../packages/lessons/src/approval.selftest.mjs',
  'activation-acceptance.selftest.mjs',
  ...partEntries('commit-content.selftest.mjs', [1, 2, 3, 4]),
  'pack-service-roles.selftest.mjs',
  'release-fetch.selftest.mjs',
  'service-supervisor.selftest.mjs',
  'supervised-mcp-role.selftest.mjs',
  'changelog-fragments.selftest.mjs',
  ...partEntries('upgrade-txn.selftest.mjs', [3]),
  'packs.selftest.mjs',
  '../../plugins/dodd/hooks/activation-guard.selftest.mjs',
  '../../plugins/dodd/hooks/knowledge-guard.selftest.mjs',
  'update-transaction.selftest.mjs',
  'conversion-preview.selftest.mjs',
  'release-artifact.selftest.mjs',
  'pack-artifact.selftest.mjs',
  'artifact-check.selftest.mjs',
  'start-dashboard.selftest.mjs',
  'ci-parallel-selftests.selftest.mjs',
  'state-backup-hardening.selftest.mjs',
  'scratch.selftest.mjs',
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
    name: 'control-plane providers homes selftest',
    cwd: '../../apps/control-plane',
    args: ['--conditions=react-server', '--import', 'tsx', 'scripts/providers-homes.selftest.ts'],
  },
  {
    name: 'control-plane proposals route selftest',
    cwd: '../../apps/control-plane',
    args: ['--conditions=react-server', '--import', 'tsx', 'scripts/proposals-route.selftest.ts'],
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
  'path-map.selftest.mjs',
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
  'hostile-harness.selftest.mjs',
  'entry-smoke.selftest.mjs',
  'fault-preload.selftest.mjs',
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
  { name: 'control-plane page kit selftest', cwd: '../../apps/control-plane', args: ['--import', 'tsx', 'scripts/page-kit.selftest.ts'] },
  { name: 'control-plane page frame selftest', cwd: '../../apps/control-plane', args: ['--import', 'tsx', 'scripts/page-frame.selftest.ts'] },
  { name: 'control-plane Carbon theme selftest', cwd: '../../apps/control-plane', args: ['--import', 'tsx', 'scripts/theme.selftest.ts'] },
  { name: 'control-plane inbox selftest', cwd: '../../apps/control-plane', args: ['--import', 'tsx', 'scripts/inbox.selftest.ts'] },
  { name: 'control-plane related list selftest', cwd: '../../apps/control-plane', args: ['--import', 'tsx', 'scripts/related-text.selftest.ts'] },
  { name: 'control-plane old urls selftest', cwd: '../../apps/control-plane', args: ['--import', 'tsx', 'scripts/old-urls.selftest.ts'] },
  { name: 'control-plane inbound archive selftest', cwd: '../../apps/control-plane', args: ['--conditions=react-server', '--import', 'tsx', 'scripts/inbound-archive.selftest.ts'] },
  '../../packages/core-lib/src/pack-tools.selftest.mjs',
  { name: 'control-plane Carbon navigation selftest', cwd: '../../apps/control-plane', args: ['--import', 'tsx', 'scripts/nav.selftest.ts'] },
  { name: 'control-plane redirects selftest', cwd: '../../apps/control-plane', args: ['--import', 'tsx', 'scripts/redirects.selftest.ts'] },
  { name: 'control-plane library frame selftest', cwd: '../../apps/control-plane', args: ['--import', 'tsx', 'scripts/library-frame.selftest.ts'] },
  { name: 'control-plane status tones selftest', cwd: '../../apps/control-plane', args: ['--import', 'tsx', 'scripts/status-tones.selftest.ts'] },
  { name: 'control-plane line diff selftest', cwd: '../../apps/control-plane', args: ['--import', 'tsx', 'scripts/line-diff.selftest.ts'] },
  { name: 'core-lib windows-process-tree selftest', cwd: '../..', args: ['--experimental-strip-types', '--test', 'packages/core-lib/src/windows-process-tree.selftest.ts'] },
  '../../packages/core-lib/src/pack-host.selftest.mjs',
  'pack-lock-plan.selftest.mjs',
  'ensure-native.selftest.mjs',
  '../../packages/core-lib/src/inbound-contract.selftest.mjs',
  // Scheduled last so its Windows rename-blocker spawn runs after heavy git/artifact suites finish.
  'versions.selftest.mjs',
];
const here = fileURLToPath(new URL('.', import.meta.url));

/**
 * Run the suites concurrently (bounded by `concurrency`), each limited to `timeoutMs`.
 * Resolves to one { name, ok, code, timedOut, seconds } per suite in input order.
 * A suite path or cwd that is not absolute is relative to this folder.
 */
export function runSuites(list, opts = {}) {
  return runPoolSuites(list, { baseDir: here, ...opts });
}

/**
 * Run `list` and return the exit code: 0 when every suite passed, 1 when one failed, and
 * 128 + the signal number when Ctrl-C (SIGINT, 130) or SIGTERM (143) stopped the run.
 */
export function main(list = suites, opts = {}) {
  const concurrency = opts.concurrency ?? (list === suites ? suiteConcurrency(process.env, { max: 8 }) : suiteConcurrency());
  return runBatch(list, { label: 'ci-parallel-selftests', baseDir: here, concurrency, ...opts });
}

if (isMainModule(import.meta.url)) process.exitCode = await main();
