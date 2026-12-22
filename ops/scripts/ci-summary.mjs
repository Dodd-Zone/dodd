#!/usr/bin/env node
// The `ci-summary` job of ci.yml: the one check the stage ruleset requires. It fails when
//   - a job it needs failed or was cancelled (a skipped job counts as passed), or
//   - the jobs API (filter=latest: the latest attempt of each job) shows any job of this run that is not success or skipped, or
//   - a leg of the `checks` matrix that this run must have (Node 26 on a pull request; 24 and 26
//     on every other event; only when the change selected code) is missing or not success.
// The last two exist because GitHub can aggregate a matrix to success when a leg was cancelled
// before a runner was assigned (seen on a public run): the needs result alone cannot be trusted.
//
//   NEEDS='<toJSON(needs)>' EVENT=<event_name> CODE=<changes.code> REPO=<owner/name> RUN_ID=<id>
//   GH_TOKEN=<token, actions: read> node ops/scripts/ci-summary.mjs
// The jobs are read again, twice at most, when GitHub could not be reached or answered with a 5xx: that says nothing
// about the run. A list that was read is judged once. RETRY_WAITS_MS=<ms>,<ms> sets the waits between the tries.
// Exit 0 passed, 1 failed (the reasons are printed), 2 usage.
import { isMainModule } from '../../packages/core-lib/src/is-main.mjs';
import { runGh } from './lib/gh.mjs';

export const MATRIX_JOB = 'checks';
export const matrixNodes = (event) => (event === 'pull_request' ? [26] : [24, 26]);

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
  const { NEEDS, EVENT, CODE, REPO, RUN_ID } = process.env;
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
    problems = judgeRun({ needs, event: EVENT, code: CODE, jobs: runJobs(REPO, RUN_ID, process.env) });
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
