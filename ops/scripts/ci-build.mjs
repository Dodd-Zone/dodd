#!/usr/bin/env node
// The dashboard build of the self-test jobs (ci.yml, `checks-dashboard` and `checks-dashboard-2`): `next build`, unless this
// run leaves it out because no test that stands on .next runs (lib/ci-tests.mjs). The browser jobs build for themselves, so a
// changed page is always built somewhere.
//
//   node ops/scripts/ci-build.mjs
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stepLeftOut } from './lib/ci-skip.mjs';
import { runPnpm } from './lib/pnpm.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
if (!stepLeftOut('build')) process.exitCode = runPnpm(['--filter', '@dodd/control-plane', 'build'], { cwd: ROOT });
