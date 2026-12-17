#!/usr/bin/env node
// The `ci-summary` job of ci.yml: the one check the stage ruleset requires. It fails when
//   - a job it needs failed or was cancelled (a skipped job counts as passed), or
//   - the jobs API shows any job of this run attempt that is not success or skipped, or
//   - a leg of the `checks` matrix that this run must have (Node 26 on a pull request; 24 and 26
//     on every other event; only when the change selected code) is missing or not success.
// The last two exist because GitHub can aggregate a matrix to success when a leg was cancelled
// before a runner was assigned (seen on a public run): the needs result alone cannot be trusted.
//
//   NEEDS='<toJSON(needs)>' EVENT=<event_name> CODE=<changes.code> REPO=<owner/name> RUN_ID=<id>
//   RUN_ATTEMPT=<n> GH_TOKEN=<token, actions: read> node ops/scripts/ci-summary.mjs
// Exit 0 passed, 1 failed (the reasons are printed), 2 usage.
import { isMainModule } from '../../packages/core-lib/src/is-main.mjs';
import { runGh } from './lib/gh.mjs';

export const MATRIX_JOB = 'checks';
export const matrixNodes = (event) => (event === 'pull_request' ? [26] : [24, 26]);

/** [{ name, status, conclusion }] of a run attempt (paged). Throws when gh fails. */
export function runJobs(repo, runId, attempt, env) {
  const jq = '.jobs[] | [.name, .status, (.conclusion // "")] | @tsv';
  const r = runGh(['api', '--paginate', `repos/${repo}/actions/runs/${runId}/attempts/${attempt}/jobs?per_page=100`, '--jq', jq], { env, timeoutMs: 60_000 });
  if (r.status !== 0) throw new Error(`cannot read the jobs of run ${runId}: ${(r.stderr || '').split('\n')[0] || `gh exit ${r.status}`}`);
  return r.stdout.split('\n').filter((l) => l.trim()).map((l) => {
    const [name, status = '', conclusion = ''] = l.split('\t');
    return { name, status, conclusion };
  });
}

/** The failures of a run: [] when it passed. needs = { job: { result } }, jobs = runJobs(). */
export function judgeRun({ needs, event, code, jobs }) {
  const problems = [];
  for (const [name, v] of Object.entries(needs ?? {})) {
    if (v?.result === 'failure' || v?.result === 'cancelled') problems.push(`${name} ${v.result}`);
  }
  for (const j of jobs) {
    if (j.name === 'ci-summary') continue;
    if (j.conclusion !== 'success' && j.conclusion !== 'skipped') problems.push(`job "${j.name}" is ${j.conclusion || j.status || 'unknown'}`);
  }
  if (String(code) === 'true') {
    for (const node of matrixNodes(event)) {
      const leg = jobs.find((j) => j.name === `${MATRIX_JOB} (${node})`);
      if (!leg) problems.push(`matrix leg "${MATRIX_JOB} (${node})" is missing`);
      else if (leg.conclusion !== 'success') problems.push(`matrix leg "${leg.name}" is ${leg.conclusion || leg.status || 'unknown'}, not success`);
    }
  }
  return [...new Set(problems)];
}

if (isMainModule(import.meta.url)) {
  const { NEEDS, EVENT, CODE, REPO, RUN_ID, RUN_ATTEMPT } = process.env;
  let needs;
  try {
    needs = JSON.parse(NEEDS ?? '');
  } catch {
    needs = null;
  }
  if (!needs || !EVENT || !REPO || !/^\d+$/.test(RUN_ID ?? '') || !/^\d+$/.test(RUN_ATTEMPT ?? '')) {
    console.error('ci-summary: NEEDS (json), EVENT, REPO, RUN_ID and RUN_ATTEMPT are required');
    process.exit(2);
  }
  let problems;
  try {
    problems = judgeRun({ needs, event: EVENT, code: CODE, jobs: runJobs(REPO, RUN_ID, RUN_ATTEMPT, process.env) });
  } catch (e) {
    problems = [e.message];
  }
  console.log(`ci-summary: needs ${Object.entries(needs).map(([k, v]) => `${k}=${v?.result}`).join(' ')}`);
  if (problems.length) {
    console.error(`ci-summary: FAILED\n${problems.map((p) => `  - ${p}`).join('\n')}`);
    process.exit(1);
  }
  console.log('ci-summary: every job passed or was skipped, and every expected matrix leg succeeded');
}
