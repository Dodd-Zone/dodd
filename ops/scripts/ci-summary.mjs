#!/usr/bin/env node
// The `ci-summary` job of ci.yml: the one check the stage ruleset requires. It fails when
//   - a job it needs failed or was cancelled (a skipped job counts as passed), or
//   - the first job (`changes`: the leak scan and the choice of the tests) was skipped, or gave no choice, or
//   - the jobs API (filter=latest: the latest attempt of each job) shows any job of this run that is not success or skipped, or
//   - a leg of the `checks` matrix that this run must have (Node 26 on a pull request; 24 and 26
//     on every other event; only when the change selected code) is missing or not success, or
//   - a job the selected groups call for (the jobs of the dashboard's checks, the parts of the browser suite and
//     `dashboard-e2e`) is missing, skipped or not success (only when the workflow passes GROUPS).
// The first job is never skipped, and a choice that is missing would leave every test out. The last three exist because GitHub can aggregate a matrix to success when a leg was cancelled
// before a runner was assigned (seen on a public run): the needs result alone cannot be trusted.
//
//   NEEDS='<toJSON(needs)>' EVENT=<event_name> CODE=<changes.code> GROUPS=<changes.groups> REPO=<owner/name> RUN_ID=<id>
//   GH_TOKEN=<token, actions: read> node ops/scripts/ci-summary.mjs
// The jobs are read again, twice at most, when GitHub could not be reached or answered with a 5xx: that says nothing
// about the run. A list that was read is judged once. RETRY_WAITS_MS=<ms>,<ms> sets the waits between the tries.
// Exit 0 passed, 1 failed (the reasons are printed), 2 usage.
import { isMainModule } from '../../packages/core-lib/src/is-main.mjs';
import { runGh } from './lib/gh.mjs';

export const MATRIX_JOB = 'checks';
export const matrixNodes = (event) => (event === 'pull_request' ? [26] : [24, 26]);
/** The browser suite: its parts, one job each (lib/workflow-lint.mjs holds them to be the whole suite), and the job that is green when they all are. */
export const E2E_JOB = 'dashboard-e2e';
export const E2E_PARTS = [1, 2, 3, 4, 5, 6].map((n) => `${E2E_JOB}-${n}`);

/** The job names a run with these groups must show as success, besides the `checks` legs. */
export function expectedJobs(groups) {
  const selected = String(groups ?? '').split(/\s+/);
  return [
    ...(selected.includes('dashboard') ? ['checks-dashboard', 'checks-dashboard-2', ...E2E_PARTS, E2E_JOB] : []),
    ...(selected.includes('scripts') ? ['checks-dashboard-scripts'] : []),
  ];
}

/** The waits before the second and the third try: with 25 s for each try, two minutes at most in all. */
export const RETRY_WAITS_MS = [15_000, 30_000];
const waitsOf = (text) => (/^\d+(,\d+)*$/.test(text ?? '') ? text.split(',').map(Number) : RETRY_WAITS_MS);

/** Whether gh failed on the way to GitHub, or on GitHub's side (5xx). Not a 4xx, and not a gh that is missing or signed out. */
export function isTemporary(stderr) {
  const code = /\bHTTP (\d{3})\b/.exec(stderr)?.[1];
  if (code) return code.startsWith('5');
  return /\b(dial (tcp|udp)|i\/o timeout|ETIMEDOUT|timeout awaiting|TLS handshake|connection (reset|refused|timed out)|client connection lost|GOAWAY|context deadline exceeded|broken pipe|no such host|network is unreachable|unexpected EOF|EOF$|error connecting to)/im.test(stderr);
}

/**
 * [{ name, status, conclusion }] of the latest attempt of each job of a run (paged). A temporary failure
 * (isTemporary) is tried again after each of `waits`; then, or on any other failure of gh, it throws.
 */
export function runJobs(repo, runId, env, waits = waitsOf(env.RETRY_WAITS_MS)) {
  const jq = '.jobs[] | [.name, .status, (.conclusion // "")] | @tsv';
  const read = () => runGh(['api', '--paginate', `repos/${repo}/actions/runs/${runId}/jobs?filter=latest&per_page=100`, '--jq', jq], { env, timeoutMs: 25_000 });
  let r = read();
  for (const ms of waits) {
    if (r.status === 0 || !isTemporary(r.stderr)) break;
    console.log(`ci-summary: GitHub could not be read (${r.stderr.split('\n')[0]}); trying again in ${Math.round(ms / 1000)} s`);
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
    r = read();
  }
  if (r.status !== 0) throw new Error(`cannot read the jobs of run ${runId}: ${(r.stderr || '').split('\n')[0] || `gh exit ${r.status}`}`);
  return r.stdout.split('\n').filter((l) => l.trim()).map((l) => {
    const [name, status = '', conclusion = ''] = l.split('\t');
    return { name, status, conclusion };
  });
}

/** The failures of a run: [] when it passed. needs = { job: { result } }, jobs = runJobs(). */
export function judgeRun({ needs, event, code, groups, jobs }) {
  const problems = [];
  for (const [name, v] of Object.entries(needs ?? {})) {
    if (v?.result === 'failure' || v?.result === 'cancelled') problems.push(`${name} ${v.result}`);
  }
  const first = needs?.changes?.result;
  if (first === 'skipped') problems.push('changes skipped: no leak scan and no choice of the tests');
  if (first === 'success' && !['true', 'false'].includes(String(code))) problems.push('changes did not say whether the change needs tests');
  if (first === 'success' && String(code) === 'true' && groups !== undefined && !String(groups).trim()) problems.push('changes named no test groups');
  for (const j of jobs) {
    if (j.name === 'ci-summary') continue;
    if (j.conclusion !== 'success' && j.conclusion !== 'skipped') problems.push(`job "${j.name}" is ${j.conclusion || j.status || 'unknown'}`);
  }
  if (String(code) === 'true') {
    const must = [
      ...matrixNodes(event).map((node) => ['matrix leg', `${MATRIX_JOB} (${node})`]),
      ...expectedJobs(groups).map((name) => ['job', name]),
    ];
    for (const [what, name] of must) {
      const found = jobs.find((j) => j.name === name);
      if (!found) problems.push(`${what} "${name}" is missing`);
      else if (found.conclusion !== 'success') problems.push(`${what} "${name}" is ${found.conclusion || found.status || 'unknown'}, not success`);
    }
  }
  return [...new Set(problems)];
}

if (isMainModule(import.meta.url)) {
  const { NEEDS, EVENT, CODE, GROUPS, REPO, RUN_ID } = process.env;
  let needs;
  try {
    needs = JSON.parse(NEEDS ?? '');
  } catch {
    needs = null;
  }
  if (!needs || !EVENT || !REPO || !/^\d+$/.test(RUN_ID ?? '')) {
    console.error('ci-summary: NEEDS (json), EVENT, REPO and RUN_ID are required');
    process.exit(2);
  }
  let problems;
  try {
    problems = judgeRun({ needs, event: EVENT, code: CODE, groups: GROUPS, jobs: runJobs(REPO, RUN_ID, process.env) });
  } catch (e) {
    problems = [e.message];
  }
  console.log(`ci-summary: needs ${Object.entries(needs).map(([k, v]) => `${k}=${v?.result}`).join(' ')}`);
  if (problems.length) {
    console.error(`ci-summary: FAILED\n${problems.map((p) => `  - ${p}`).join('\n')}`);
    process.exit(1);
  }
  console.log('ci-summary: every job passed or was skipped, and every expected matrix leg and job succeeded');
}
