// Bounded parallel runner for the `hooks`-gated selftests in CI's `checks` job
// (runs on Node 24 and 26). Keeps only hook scripts here so ci-select.selftest.mjs
// verifies every file they load maps to the `hooks` CI group.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMainModule } from '../../packages/core-lib/src/is-main.mjs';
import { runChosen } from './lib/ci-skip.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));

// Longest-first (LPT) order.
export const SUITES = [
  '../../plugins/dodd/hooks/pretool-timing.selftest.mjs',
  '../../plugins/dodd/hooks/pretool-equivalence.selftest.mjs',
  '../../plugins/dodd/hooks/installed-claude.selftest.mjs',
  '../../plugins/dodd/hooks/git-guard.selftest.mjs',
  '../../plugins/dodd/hooks/codex-hook.selftest.mjs',
  '../../plugins/dodd/hooks/notices.selftest.mjs',
  '../../plugins/dodd/hooks/guard-answers.selftest.mjs',
  '../../plugins/dodd/hooks/guard-files.selftest.mjs',
  '../../plugins/dodd/hooks/guard-forms.selftest.mjs',
  '../../plugins/dodd/hooks/agy-hook.selftest.mjs',
  '../../plugins/dodd/hooks/presence.selftest.mjs',
  '../../plugins/dodd/hooks/verify-hook.selftest.mjs',
  '../../plugins/dodd/hooks/model-advisor.selftest.mjs',
  '../../plugins/dodd/hooks/advisor-context.selftest.mjs',
];

if (isMainModule(import.meta.url)) {
  process.exitCode = await runChosen(SUITES, {
    label: 'ci-parallel-hooks',
    baseDir: HERE,
  });
}
