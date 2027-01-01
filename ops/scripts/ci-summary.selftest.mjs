#!/usr/bin/env node
// Self-test for ci-summary.mjs, the required `ci-summary` job of ci.yml: red when a needed
// job failed or was cancelled, when any job of the run is not success or skipped, and when a
// leg of the `checks` matrix, or a dashboard job the selected groups call for, is missing, cancelled
// or skipped (GitHub can report a matrix as success without it). gh is a stub (DODD_GH_BIN); nothing reaches GitHub.
//
//   node ops/scripts/ci-summary.selftest.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { RETRY_WAITS_MS, expectedJobs, isTemporary, judgeRun, matrixNodes, runJobs } from './ci-summary.mjs';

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
{
  const none = [ok('leak-scan'), { name: 'checks', status: 'completed', conclusion: 'skipped' }];
  check('the first job was skipped (no leak scan, no choice): fails', /^changes skipped/.test(judgeRun({ needs: { changes: { result: 'skipped' }, checks: { result: 'skipped' } }, event: 'pull_request', code: '', groups: '', jobs: [{ name: 'leak-scan', status: 'completed', conclusion: 'skipped' }, none[1]] }).join()));
  for (const code of ['', undefined]) check(`the first job passed without a choice (${JSON.stringify(code)}): fails, every test was skipped`, /did not say/.test(judgeRun({ needs: { changes: { result: 'success' }, checks: { result: 'skipped' } }, event: 'merge_group', code, groups: 'packages', jobs: none }).join()));
  check('code selected but no group named: fails, every step was skipped', judgeRun({ needs: needsOk, event: 'push', code: 'true', groups: '', jobs: J() }).join() === 'changes named no test groups');
}
check('a needed job that failed fails', judgeRun({ needs: { ...needsOk, 'checks-scripts': { result: 'failure' } }, event: 'push', code: 'true', jobs: J() }).join() === 'checks-scripts failure');
check('a needed job that was cancelled fails', judgeRun({ needs: { ...needsOk, 'leak-scan': { result: 'cancelled' } }, event: 'push', code: 'true', jobs: J() }).join() === 'leak-scan cancelled');
check('any job of the run that failed fails, even one outside needs', /"extra" is failure/.test(judgeRun({ needs: needsOk, event: 'push', code: 'true', jobs: J({ name: 'extra', status: 'completed', conclusion: 'failure' }) }).join()));
const PARTS = [...[1, 2, 3, 4, 5, 6].map((n) => `dashboard-e2e-${n}`), 'dashboard-e2e'];
check('the dashboard group calls for the build job, every part of the browser suite and the job over them; the scripts group for the other job',
  expectedJobs('dashboard').join() === ['checks-dashboard', 'checks-dashboard-2', ...PARTS].join() && expectedJobs('scripts').join() === 'checks-dashboard-scripts' &&
  expectedJobs('packages hooks').length === 0 && expectedJobs('none').length === 0 && expectedJobs(undefined).length === 0);
const BOARD = ['checks-dashboard', 'checks-dashboard-2', 'checks-dashboard-scripts', ...PARTS];
const board = (jobs = J(...BOARD.map(ok))) => judgeRun({ needs: needsOk, event: 'pull_request', code: 'true', groups: 'packages scripts dashboard', jobs });
check('every dashboard job and part succeeded: passes', board().length === 0, board());
for (const name of BOARD) {
  const what = `job "${name}"`;
  check(`${name} missing: fails`, board(without(J(...BOARD.map(ok)), name)).join() === `${what} is missing`);
  for (const conclusion of ['failure', 'cancelled', 'skipped', '']) {
    check(`${name} ${conclusion || 'without a conclusion'}: fails`, board(swap(J(...BOARD.map(ok)), name, conclusion)).some((p) => p.includes(`${what} is`)));
  }
}
check('the group not selected: its jobs may be skipped', judgeRun({ needs: needsOk, event: 'pull_request', code: 'true', groups: 'hooks', jobs: J({ name: 'dashboard-e2e', status: 'completed', conclusion: 'skipped' }) }).length === 0);
check('skipped jobs count as passed (macos, the changelog check outside a PR)', judgeRun({ needs: { ...needsOk, macos: { result: 'skipped' } }, event: 'pull_request', code: 'true', jobs: [...without(J(), 'checks (24)'), { name: 'macos', status: 'completed', conclusion: 'skipped' }] }).length === 0);

// --- ci.yml wires it: the job runs this script with the run's own ids and needs every other job
const ciText = fs.readFileSync(path.join(HERE, '..', '..', '.github', 'workflows', 'ci.yml'), 'utf8');
const jobNames = [...ciText.matchAll(/^ {2}([\w-]+):$/gm)].map((m) => m[1]).filter((n) => !['push', 'pull_request', 'merge_group', 'workflow_dispatch'].includes(n));
const summary = (ciText.split('\n  ci-summary:\n')[1] ?? '').split(/\n  [\w-]+:\n/)[0];
const needsList = (/needs: \[([^\]]*)\]/.exec(summary)?.[1] ?? '').split(',').map((x) => x.trim()).filter(Boolean);
check('ci.yml: ci-summary needs every other job (a new job must be added to its needs)', jobNames.filter((n) => n !== 'ci-summary').every((n) => needsList.includes(n)) && !needsList.includes('ci-summary'), { jobNames, needsList });
check('ci.yml: ci-summary runs ci-summary.mjs with needs, event, code, repo and run id, and may read actions', ['NEEDS: ${{ toJSON(needs) }}', 'EVENT: ${{ github.event_name }}', 'CODE: ${{ needs.changes.outputs.code }}', 'GROUPS: ${{ needs.changes.outputs.groups }}', 'RUN_ID: ${{ github.run_id }}', 'node ops/scripts/ci-summary.mjs', 'actions: read', 'if: ${{ always() }}'].every((t) => summary.includes(t)), summary);
check('ci.yml: ci-summary runs the script from the base checkout (merge group base, PR base, else the sha), with a head-copy fallback only when the base has none', summary.includes('ref: ${{ github.event.merge_group.base_sha || github.event.pull_request.base.sha || github.sha }}') && summary.includes("if: ${{ hashFiles('ops/scripts/ci-summary.mjs') == '' }}") && summary.includes('path: head-copy') && !/RUN_ATTEMPT/.test(summary), summary);
check('ci.yml: ci-summary has no "- run:" line (release.mjs and ci-local replay those)', !/^\s*- run:/m.test(summary));

// --- the jobs lookup and the CLI over a gh stub
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ci-summary-selftest-'));
const stub = path.join(tmp, 'gh-stub.mjs');
const jobsFile = path.join(tmp, 'jobs.json');
fs.writeFileSync(stub, [
  "import fs from 'node:fs';",
  'const a = process.argv.slice(2);',
  // STUB_FAIL: every call fails with this text; STUB_FAIL_ONCE: only the first one does. Each call adds a line to STUB_CALLS.
  "fs.appendFileSync(process.env.STUB_CALLS, 'call\\n');",
  "const first = fs.readFileSync(process.env.STUB_CALLS, 'utf8') === 'call\\n';",
  "const failure = process.env.STUB_FAIL || (first && process.env.STUB_FAIL_ONCE);",
  "if (failure) { process.stderr.write(failure + '\\n'); process.exit(1); }",
  "if (!/^repos\\/o\\/r\\/actions\\/runs\\/42\\/jobs\\?filter=latest&per_page=100$/.test(a.find((x, i) => i && !x.startsWith('--')))) { process.stderr.write('stub: unhandled ' + a.join(' ') + '\\n'); process.exit(1); }",
  "const jobs = JSON.parse(fs.readFileSync(process.env.STUB_JOBS, 'utf8'));",
  "process.stdout.write(jobs.map((j) => `${j.name}\\t${j.status}\\t${j.conclusion}`).join('\\n') + '\\n');",
].join('\n'));
const put = (jobs) => fs.writeFileSync(jobsFile, JSON.stringify(jobs));
const callsFile = path.join(tmp, 'calls');
const calls = () => fs.readFileSync(callsFile, 'utf8').split('\n').length - 1;
/** The environment of one run; it also starts the count of its gh calls again. */
const env = (extra = {}) => { fs.writeFileSync(callsFile, ''); return { ...process.env, ...base, ...extra }; };
const base = { DODD_GH_BIN: stub, STUB_CALLS: callsFile, RETRY_WAITS_MS: '0,0', STUB_JOBS: jobsFile, NEEDS: JSON.stringify(needsOk), EVENT: 'push', CODE: 'true', REPO: 'o/r', RUN_ID: '42' };
const cli = (e) => spawnSync(process.execPath, [path.join(HERE, 'ci-summary.mjs')], { encoding: 'utf8', env: e });
put(J());
check('runJobs reads name, status and conclusion', runJobs('o/r', '42', env()).find((j) => j.name === 'checks (24)')?.conclusion === 'success');
let r = cli(env());
check('CLI: everything passed: exit 0', r.status === 0 && /every expected matrix leg and job succeeded/.test(r.stdout), r);
put(swap(J(), 'checks (24)', 'cancelled'));
r = cli(env());
check('CLI: a cancelled matrix leg: exit 1 naming it', r.status === 1 && /checks \(24\)/.test(r.stderr), r);
check('CLI: a list that shows a red job is not asked for again', calls() === 1, calls());
put(without(J(), 'checks (24)'));
r = cli(env());
check('CLI: a list without a job the run must have fails, and is not asked for again', r.status === 1 && /"checks \(24\)" is missing/.test(r.stderr) && calls() === 1, { r, calls: calls() });
put(J());
r = cli(env({ STUB_FAIL: 'HTTP 500: stub failure' }));
check('CLI: an unreadable jobs list fails closed', r.status === 1 && /cannot read the jobs/.test(r.stderr), r);
check('CLI: it was asked for three times', calls() === 3, calls());
const offline = 'Get "https://api.github.com/repos/o/r/actions/runs/42/jobs?filter=latest&per_page=100": dial tcp 192.0.2.1:443: i/o timeout';
for (const text of [offline, 'gh: Bad Gateway (HTTP 502)']) {
  r = cli(env({ STUB_FAIL_ONCE: text }));
  check(`CLI: the first try fails, the second works: exit 0 (${text.slice(-30)})`, r.status === 0 && calls() === 2, { r, calls: calls() });
}
put(swap(J(), 'checks (24)', 'failure'));
r = cli(env({ STUB_FAIL_ONCE: offline }));
check('CLI: the first try fails, the second shows a red job: exit 1, and no third try', r.status === 1 && /checks \(24\)/.test(r.stderr) && calls() === 2, { r, calls: calls() });
put(J());
for (const text of ['gh: Not Found (HTTP 404)', 'gh: API rate limit exceeded (HTTP 403)', 'To get started with GitHub CLI, please run:  gh auth login']) {
  r = cli(env({ STUB_FAIL: text }));
  check(`CLI: fails at once, without a second try (${text.slice(0, 40)})`, r.status === 1 && /cannot read the jobs/.test(r.stderr) && calls() === 1, { r, calls: calls() });
}
for (const text of ['read tcp 192.0.2.2:5000->192.0.2.1:443: read: connection timed out', 'http2: client connection lost', 'http2: server sent GOAWAY and closed the connection', 'context deadline exceeded (Client.Timeout exceeded while awaiting headers)', 'write tcp 192.0.2.2:5000->192.0.2.1:443: write: broken pipe']) {
  check(`a connection that breaks off is tried again (${text.slice(-40)})`, isTemporary(text));
}
check('a gh that ran out of time is tried again, one that is not installed is not', isTemporary('spawnSync gh ETIMEDOUT') && !isTemporary('spawnSync gh ENOENT'));
check('without RETRY_WAITS_MS: three tries of 25 s and the waits take two minutes at most', RETRY_WAITS_MS.length === 2 && 3 * 25_000 + RETRY_WAITS_MS.reduce((a, b) => a + b, 0) <= 120_000);
r = cli(env({ NEEDS: '{' }));
check('CLI: unreadable needs is a usage error, never a pass', r.status === 2, r);
r = cli(env({ RUN_ID: '' }));
check('CLI: no run id is a usage error', r.status === 2, r);

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`ci-summary selftest: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
