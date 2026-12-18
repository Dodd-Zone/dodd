#!/usr/bin/env node
// Self-test for ci-summary.mjs, the required `ci-summary` job of ci.yml: red when a needed
// job failed or was cancelled, when any job of the run is not success or skipped, and when a
// leg of the `checks` matrix the run must have is missing, cancelled or skipped (GitHub can
// report the matrix as success without it). gh is a stub (DODD_GH_BIN); nothing reaches GitHub.
//
//   node ops/scripts/ci-summary.selftest.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DASHBOARD_E2E_SHARDS, judgeRun, matrixNodes, runJobs } from './ci-summary.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
let passed = 0;
let failed = 0;
const check = (name, cond, detail = '') => {
  if (cond) passed++;
  else {
    failed++;
    console.log(`FAIL ${name}${detail ? `\n     ${JSON.stringify(detail)}` : ''}`);
  }
};

const ok = (name) => ({ name, status: 'completed', conclusion: 'success' });
const J = (...extra) => [ok('changes'), ok('leak-scan'), ok('checks (24)'), ok('checks (26)'), ok('checks-scripts'), { name: 'macos', status: 'completed', conclusion: 'skipped' }, { name: 'ci-summary', status: 'in_progress', conclusion: '' }, ...extra];
const without = (jobs, name) => jobs.filter((j) => j.name !== name);
const swap = (jobs, name, conclusion) => jobs.map((j) => (j.name === name ? { ...j, conclusion } : j));
const needsOk = { changes: { result: 'success' }, checks: { result: 'success' }, macos: { result: 'skipped' } };

check('matrix legs: Node 26 on a PR, 24 and 26 otherwise', matrixNodes('pull_request').join() === '26' && matrixNodes('push').join() === '24,26' && matrixNodes('merge_group').join() === '24,26' && matrixNodes('workflow_dispatch').join() === '24,26');
check('push, code selected, both legs succeeded: passes', judgeRun({ needs: needsOk, event: 'push', code: 'true', jobs: J() }).length === 0);
check('a PR needs only the Node 26 leg', judgeRun({ needs: needsOk, event: 'pull_request', code: 'true', jobs: without(J(), 'checks (24)') }).length === 0);
check('merge_group needs both legs', judgeRun({ needs: needsOk, event: 'merge_group', code: 'true', jobs: without(J(), 'checks (24)') }).join() === 'matrix leg "checks (24)" is missing');
check('a leg cancelled before a runner was assigned, though needs says success: fails', judgeRun({ needs: needsOk, event: 'push', code: 'true', jobs: swap(J(), 'checks (24)', 'cancelled') }).some((p) => /"checks \(24\)" is cancelled/.test(p)));
check('a leg that was skipped fails when the change selected code', /not success/.test(judgeRun({ needs: needsOk, event: 'push', code: 'true', jobs: swap(J(), 'checks (26)', 'skipped') }).join()));
check('a leg still without a conclusion fails', judgeRun({ needs: needsOk, event: 'push', code: 'true', jobs: swap(J(), 'checks (26)', '') }).length >= 1);
check('a missing PR leg fails', judgeRun({ needs: needsOk, event: 'pull_request', code: 'true', jobs: without(J(), 'checks (26)') }).join() === 'matrix leg "checks (26)" is missing');
check('no code selected (docs-only, a train landing): no leg is required and a skipped checks job passes', judgeRun({ needs: needsOk, event: 'push', code: 'false', jobs: [ok('changes'), { name: 'checks', status: 'completed', conclusion: 'skipped' }, { name: 'ci-summary', status: 'in_progress', conclusion: '' }] }).length === 0);
check('a needed job that failed fails', judgeRun({ needs: { ...needsOk, 'checks-scripts': { result: 'failure' } }, event: 'push', code: 'true', jobs: J() }).join() === 'checks-scripts failure');
check('a needed job that was cancelled fails', judgeRun({ needs: { ...needsOk, 'leak-scan': { result: 'cancelled' } }, event: 'push', code: 'true', jobs: J() }).join() === 'leak-scan cancelled');
check('any job of the run that failed fails, even one outside needs', /"extra" is failure/.test(judgeRun({ needs: needsOk, event: 'push', code: 'true', jobs: J({ name: 'extra', status: 'completed', conclusion: 'failure' }) }).join()));
check('skipped jobs count as passed (macos, the changelog check outside a PR)', judgeRun({ needs: { ...needsOk, macos: { result: 'skipped' } }, event: 'pull_request', code: 'true', jobs: [...without(J(), 'checks (24)'), { name: 'macos', status: 'completed', conclusion: 'skipped' }] }).length === 0);

const shardNames = DASHBOARD_E2E_SHARDS.map((shard) => `dashboard-e2e (${shard})`);
const dashboardJobs = J(...['dashboard-build', 'checks-dashboard', 'checks-dashboard-scripts', ...shardNames].map(ok));
const dashboard = (jobs) => judgeRun({ needs: { ...needsOk, 'dashboard-e2e': { result: 'success' } }, event: 'merge_group', code: 'true', groups: 'packages scripts dashboard', jobs });
check('dashboard selected: build, checks and both shards passed', dashboard(dashboardJobs).length === 0);
for (const name of ['dashboard-build', 'checks-dashboard', 'checks-dashboard-scripts', ...shardNames]) {
  check(`${name}: a missing required job fails`, dashboard(without(dashboardJobs, name)).some((p) => p.includes(`"${name}" is missing`)));
}
for (const name of shardNames) {
  for (const state of ['skipped', 'cancelled', 'failure', 'queued']) {
    const jobs = state === 'queued'
      ? dashboardJobs.map((j) => j.name === name ? { ...j, status: state, conclusion: '' } : j)
      : swap(dashboardJobs, name, state);
    check(`${name}: ${state} fails despite a success in needs`, dashboard(jobs).some((p) => p.includes(`"${name}" is ${state}, not success`)));
  }
}
check('scripts-only needs dashboard script checks without a dashboard build or browser shards',
  judgeRun({ needs: needsOk, event: 'push', code: 'true', groups: 'scripts', jobs: J(ok('checks-dashboard-scripts')) }).length === 0 &&
  judgeRun({ needs: needsOk, event: 'push', code: 'true', groups: 'scripts', jobs: J() }).join() === 'required job "checks-dashboard-scripts" is missing');

// --- ci.yml wires it: the job runs this script with the run's own ids and needs every other job
const ciText = fs.readFileSync(path.join(HERE, '..', '..', '.github', 'workflows', 'ci.yml'), 'utf8');
const jobNames = [...ciText.matchAll(/^ {2}([\w-]+):$/gm)].map((m) => m[1]).filter((n) => !['push', 'pull_request', 'merge_group', 'workflow_dispatch'].includes(n));
const summary = (ciText.split('\n  ci-summary:\n')[1] ?? '').split(/\n  [\w-]+:\n/)[0];
const needsList = (/needs: \[([^\]]*)\]/.exec(summary)?.[1] ?? '').split(',').map((x) => x.trim()).filter(Boolean);
check('ci.yml: ci-summary needs every other job (a new job must be added to its needs)', jobNames.filter((n) => n !== 'ci-summary').every((n) => needsList.includes(n)) && !needsList.includes('ci-summary'), { jobNames, needsList });
check('ci.yml: ci-summary supplies needs, event, code, selected groups, repo and run ID', ['NEEDS: ${{ toJSON(needs) }}', 'EVENT: ${{ github.event_name }}', 'CODE: ${{ needs.changes.outputs.code }}', 'GROUPS_SELECTED: ${{ needs.changes.outputs.groups }}', 'RUN_ID: ${{ github.run_id }}', 'node ops/scripts/ci-summary.mjs', 'actions: read', 'if: ${{ always() }}'].every((t) => summary.includes(t)), summary);
check('ci.yml: the base checker runs first, with a head copy supplement while the base predates sharding',
  summary.includes('ref: ${{ github.event.merge_group.base_sha || github.event.pull_request.base.sha || github.sha }}') &&
  summary.includes('git grep -q DASHBOARD_E2E_SHARDS -- ops/scripts/ci-summary.mjs') &&
  summary.includes("if: steps.contract.outputs.head == 'true'") &&
  summary.includes('path: head-copy') &&
  /node ops\/scripts\/ci-summary\.mjs; fi\s+if.+node head-copy\/ops\/scripts\/ci-summary\.mjs/.test(summary), summary);
const e2e = (ciText.split('\n  dashboard-e2e:\n')[1] ?? '').split(/\n  [\w-]+:\n/)[0];
check('ci.yml: the job names and shards match the expected matrix',
  e2e.includes("name: dashboard-e2e (${{ matrix.shard }})") &&
  e2e.includes(`shard: [${DASHBOARD_E2E_SHARDS.map((shard) => `'${shard}'`).join(', ')}]`), e2e);
check('ci.yml: ci-summary has no "- run:" line (release.mjs and ci-local replay those)', !/^\s*- run:/m.test(summary));

const runner = path.join(HERE, '../../apps/control-plane/e2e/run.mjs');
const listSpecs = (...args) => spawnSync(process.execPath, [runner, '--list', ...args], { encoding: 'utf8' });
const specs = listSpecs();
const shards = DASHBOARD_E2E_SHARDS.map((shard) => listSpecs('--shard', shard));
const names = (run) => run.stdout.trim().split(/\r?\n/).filter(Boolean);
const allNames = names(specs).sort();
const shardNamesSeen = shards.flatMap(names).sort();
check('browser shards cover the whole spec list once, in two nonempty groups',
  specs.status === 0 && shards.every((r) => r.status === 0 && names(r).length > 0) &&
  allNames.join() === shardNamesSeen.join() && new Set(shardNamesSeen).size === allNames.length);
check('browser runner rejects an invalid or empty shard selection',
  listSpecs('--shard', '3/2').status === 2 && listSpecs('--only', 'no-such-spec', '--shard', '1/2').status === 2);

// --- the jobs lookup and the CLI over a gh stub
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ci-summary-selftest-'));
const stub = path.join(tmp, 'gh-stub.mjs');
const jobsFile = path.join(tmp, 'jobs.json');
fs.writeFileSync(stub, [
  "import fs from 'node:fs';",
  'const a = process.argv.slice(2);',
  "if (process.env.STUB_FAIL) { process.stderr.write('HTTP 500: stub failure\\n'); process.exit(1); }",
  "if (!/^repos\\/o\\/r\\/actions\\/runs\\/42\\/jobs\\?filter=latest&per_page=100$/.test(a.find((x, i) => i && !x.startsWith('--')))) { process.stderr.write('stub: unhandled ' + a.join(' ') + '\\n'); process.exit(1); }",
  "const jobs = JSON.parse(fs.readFileSync(process.env.STUB_JOBS, 'utf8'));",
  "process.stdout.write(jobs.map((j) => `${j.name}\\t${j.status}\\t${j.conclusion}`).join('\\n') + '\\n');",
].join('\n'));
const put = (jobs) => fs.writeFileSync(jobsFile, JSON.stringify(jobs));
const env = (extra = {}) => ({ ...process.env, DODD_GH_BIN: stub, STUB_JOBS: jobsFile, NEEDS: JSON.stringify(needsOk), EVENT: 'push', CODE: 'true', REPO: 'o/r', RUN_ID: '42', ...extra });
const cli = (e) => spawnSync(process.execPath, [path.join(HERE, 'ci-summary.mjs')], { encoding: 'utf8', env: e });
put(J());
check('runJobs reads name, status and conclusion', runJobs('o/r', '42', env()).find((j) => j.name === 'checks (24)')?.conclusion === 'success');
let r = cli(env());
check('CLI: everything passed: exit 0', r.status === 0 && /every required job succeeded/.test(r.stdout), r);
put(swap(J(), 'checks (24)', 'cancelled'));
r = cli(env());
check('CLI: a cancelled matrix leg: exit 1 naming it', r.status === 1 && /checks \(24\)/.test(r.stderr), r);
put(without(dashboardJobs, shardNames[1]));
r = cli(env({ GROUPS_SELECTED: 'dashboard' }));
check('CLI: a missing browser shard: exit 1 naming it', r.status === 1 && r.stderr.includes(shardNames[1]), r);
put(J());
r = cli(env({ STUB_FAIL: '1' }));
check('CLI: an unreadable jobs list fails closed', r.status === 1 && /cannot read the jobs/.test(r.stderr), r);
r = cli(env({ NEEDS: '{' }));
check('CLI: unreadable needs is a usage error, never a pass', r.status === 2, r);
r = cli(env({ RUN_ID: '' }));
check('CLI: no run id is a usage error', r.status === 2, r);

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`ci-summary selftest: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
