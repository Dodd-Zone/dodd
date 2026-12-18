#!/usr/bin/env node
// The `ci-summary` job of ci.yml: the one check the stage ruleset requires. It fails when
//   - a job it needs failed or was cancelled (a skipped job counts as passed), or
//   - the jobs API (filter=latest: the latest attempt of each job) shows any job of this run that is not success or skipped, or
//   - a required job is missing or did not succeed (Node checks for code, dashboard build
//     and browser shards for dashboard, dashboard script checks for scripts).
// The last two exist because GitHub can aggregate a matrix to success when a leg was cancelled
// before a runner was assigned (seen on a public run): the needs result alone cannot be trusted.
//
//   NEEDS='<toJSON(needs)>' EVENT=<event_name> CODE=<changes.code> GROUPS_SELECTED=<changes.groups> REPO=<owner/name> RUN_ID=<id>
//   GH_TOKEN=<token, actions: read> node ops/scripts/ci-summary.mjs
// Exit 0 passed, 1 failed (the reasons are printed), 2 usage.
import { isMainModule } from '../../packages/core-lib/src/is-main.mjs';
import { runGh } from './lib/gh.mjs';

export const MATRIX_JOB = 'checks';
export const matrixNodes = (event) => (event === 'pull_request' ? [26] : [24, 26]);
export const DASHBOARD_E2E_SHARDS = ['1/2', '2/2'];

/** [{ name, status, conclusion }] of the latest attempt of each job of a run (paged). Throws when gh fails. */
export function runJobs(repo, runId, env) {
  const jq = '.jobs[] | [.name, .status, (.conclusion // "")] | @tsv';
  const r = runGh(['api', '--paginate', `repos/${repo}/actions/runs/${runId}/jobs?filter=latest&per_page=100`, '--jq', jq], { env, timeoutMs: 60_000 });
  if (r.status !== 0) throw new Error(`cannot read the jobs of run ${runId}: ${(r.stderr || '').split('\n')[0] || `gh exit ${r.status}`}`);
  return r.stdout.split('\n').filter((l) => l.trim()).map((l) => {
    const [name, status = '', conclusion = ''] = l.split('\t');
    return { name, status, conclusion };
  });
}

/** The failures of a run: [] when it passed. needs = { job: { result } }, jobs = runJobs(). */
export function judgeRun({ needs, event, code, groups = '', jobs }) {
  const problems = [];
  for (const [name, v] of Object.entries(needs ?? {})) {
    if (v?.result === 'failure' || v?.result === 'cancelled') problems.push(`${name} ${v.result}`);
  }
  for (const j of jobs) {
    if (j.name === 'ci-summary') continue;
    if (j.conclusion !== 'success' && j.conclusion !== 'skipped') problems.push(`job "${j.name}" is ${j.conclusion || j.status || 'unknown'}`);
  }
  if (String(code) === 'true') {
    const requireSuccess = (name, label) => {
      const job = jobs.find((item) => item.name === name);
      if (!job) problems.push(`${label} "${name}" is missing`);
      else if (job.conclusion !== 'success') problems.push(`${label} "${name}" is ${job.conclusion || job.status || 'unknown'}, not success`);
    };
    for (const node of matrixNodes(event)) {
      requireSuccess(`${MATRIX_JOB} (${node})`, 'matrix leg');
    }
    const selected = groups.split(/\s+/);
    if (selected.includes('dashboard')) {
      requireSuccess('dashboard-build', 'required job');
      requireSuccess('checks-dashboard', 'required job');
      for (const shard of DASHBOARD_E2E_SHARDS) requireSuccess(`dashboard-e2e (${shard})`, 'matrix leg');
    }
    if (selected.includes('scripts')) requireSuccess('checks-dashboard-scripts', 'required job');
  }
  return [...new Set(problems)];
}

if (isMainModule(import.meta.url)) {
  const { NEEDS, EVENT, CODE, GROUPS_SELECTED, REPO, RUN_ID } = process.env;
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
    problems = judgeRun({ needs, event: EVENT, code: CODE, groups: GROUPS_SELECTED, jobs: runJobs(REPO, RUN_ID, process.env) });
  } catch (e) {
    problems = [e.message];
  }
  console.log(`ci-summary: needs ${Object.entries(needs).map(([k, v]) => `${k}=${v?.result}`).join(' ')}`);
  if (problems.length) {
    console.error(`ci-summary: FAILED\n${problems.map((p) => `  - ${p}`).join('\n')}`);
    process.exit(1);
  }
  console.log('ci-summary: every job passed or was skipped, and every required job succeeded');
}
