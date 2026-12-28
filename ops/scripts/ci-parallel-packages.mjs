// Bounded parallel runner for the `packages`-gated selftests in CI's `checks` job
// (runs on Node 24 and 26). Flattens each package's `selftest` script from its
// package.json into one shared LPT worker pool so packages run concurrently without
// nested concurrency storms or extra pnpm wrapper spawns.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMainModule } from '../../packages/core-lib/src/is-main.mjs';
import { runChosen } from './lib/ci-skip.mjs';
import { suiteConcurrency } from './lib/parallel-runner.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');

// Ordered longest-first (LPT) across packages; every entry stays under the `packages` CI group.
// Note: @dodd/lessons and packages/core-lib/src/state-layout.selftest.mjs remain standalone
// steps in ci.yml because ci-select.selftest.mjs pins their direct commands.
const PACKAGES = [
  'services/jobs',
  'packages/claude-runner',
  'services/mcp',
  'packages/tasks',
  'packages/project-context',
  'packages/activation',
  'packages/content-index',
  'packages/run-state',
  'packages/job-config',
  'packages/ui',
];

const DIRECT = [
  '../../packages/core-lib/src/trim-text.selftest.mjs',
  '../../packages/core-lib/src/command-quote.selftest.mjs',
  '../../packages/core-lib/src/quotas.selftest.mjs',
  '../../packages/core-lib/src/outcomes.selftest.mjs',
  '../../packages/core-lib/src/content-links.selftest.mjs',
  '../../packages/core-lib/src/linear-text.selftest.mjs',
  '../../packages/core-lib/src/token-shapes.selftest.mjs',
  '../../packages/core-lib/src/repo-url.selftest.mjs',
  '../../packages/core-lib/src/scaling-cost.selftest.mjs',
  '../../packages/core-lib/src/file-memory.selftest.mjs',
];

/** Expand one package's `scripts.selftest` string into runnable pool entries. */
export function expandPackageSelftest(pkgRel) {
  const pkgDir = path.join(ROOT, pkgRel);
  const pkg = JSON.parse(fs.readFileSync(path.join(pkgDir, 'package.json'), 'utf8'));
  const cmd = String(pkg.scripts?.selftest ?? '').trim();
  if (!cmd) throw new Error(`${pkgRel}/package.json has no scripts.selftest`);
  // Commands are split on spaces, not run by a shell: refuse anything a shell would chain or redirect.
  if (/[;&|<>`$()]/.test(cmd)) throw new Error(`${pkgRel}: selftest script uses shell syntax the runner cannot run: "${cmd}"`);
  const tokens = cmd.split(/\s+/);
  if (tokens[0] !== 'node') throw new Error(`${pkgRel}: unsupported selftest runner "${cmd}"`);
  if (tokens[1]?.endsWith('run-scripts.mjs')) {
    const out = [];
    let reactServer = false;
    for (let i = 2; i < tokens.length; i++) {
      const a = tokens[i];
      if (a === '--rs') reactServer = true;
      else if (a === '--std') reactServer = false;
      else if (a === '--concurrency') {
        // The shared pool runs every file concurrently; a package that limits its own
        // concurrency (shared state) cannot be flattened silently.
        throw new Error(`${pkgRel}: selftest sets --concurrency ${tokens[i + 1]}; run it as its own step instead`);
      }
      else {
        const args = [];
        if (reactServer) args.push('--conditions=react-server');
        if (/\.tsx?$/i.test(a)) args.push('--import', 'tsx');
        args.push(a);
        out.push({ name: `${pkg.name} ${a}`, cwd: pkgDir, args });
      }
    }
    if (!out.length) throw new Error(`${pkgRel}: run-scripts.mjs listed no files`);
    return out;
  }
  return [{ name: `${pkg.name} selftest`, cwd: pkgDir, args: tokens.slice(1) }];
}

export function buildPackageSuites() {
  return [
    ...PACKAGES.flatMap((pkgRel) => expandPackageSelftest(pkgRel)),
    ...DIRECT,
  ];
}

if (isMainModule(import.meta.url)) {
  process.exitCode = await runChosen(buildPackageSuites(), {
    label: 'ci-parallel-packages',
    baseDir: HERE,
    concurrency: suiteConcurrency(process.env, { max: 8 }),
  });
}
