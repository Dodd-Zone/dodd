// The GitHub API surface of one pull request for the tier computation and the evidence check (lib/council-pass.mjs), as the
// canned answers of fixtures/council-gh-stub.mjs: its files, the trees of its head and merge base, the path map at its base commit, the
// CI of its head, the evidence pack in its body, and (for the reporter's attestation) the ci.yml at its base and head and the jobs of its run. world({ repo, number, head, ... }) returns { pr, canned } to put in the stub's state.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const MAP_TEXT = fs.readFileSync(path.join(HERE, '..', '..', '..', '.github', 'path-map.json'), 'utf8');
export const CI_TEXT = fs.readFileSync(path.join(HERE, '..', '..', '..', '.github', 'workflows', 'ci.yml'), 'utf8');
export const RULE_TEXT = fs.readFileSync(path.join(HERE, '..', '..', '..', '.github', 'review-rule.json'), 'utf8');
export const HEAVY = ['checks (26)', 'checks-scripts', 'checks-dashboard', 'checks-dashboard-2', 'checks-dashboard-scripts', ...[1, 2, 3, 4, 5, 6].map((n) => `dashboard-e2e-${n}`), 'dashboard-e2e'];
export const BASE = 'b'.repeat(40);
export const MERGE_BASE = 'c'.repeat(40);
export const b64 = (s) => Buffer.from(s).toString('base64');
const blobSha = (label) => crypto.createHash('sha1').update(label).digest('hex');
export const packBody = (head, tier, over = {}) => {
  const check = { command: 'node a.mjs', argv: ['node', 'a.mjs'], cwd: '.', exit_code: 0, started_at: '2026-12-10T10:00:00Z', ended_at: '2026-12-10T10:01:00Z', after_last_edit: true, head, clean: true };
  const pack = { schema: 1, head, tier, built_at: '2026-12-10T10:02:00Z', criteria: [{ criterion: 'it works', covered_by: 'node a.mjs', result: 'pass' }], checks: [check], failure_paths: [{ path: 'it fails', test: 'node a.mjs' }], ci: { conclusion: 'success', sha: head }, platforms: [{ os: 'win32', ran: true }], unverified: [], ...over };
  return `<!-- evidence -->\n\`\`\`json\n${JSON.stringify(pack)}\n\`\`\`\n<!-- /evidence -->`;
};
// extraBases: more commits to answer the contents API for (the base a council PASS was bound to); jobs: { name: conclusion } of the head's ci.yml
// run (a name set to null is missing); headCi: the head's ci.yml text; run: false for a head with no run
// (GitHub lists the pull request as it is now); timeline: the pull request's timeline events.
const checkRuns = (list, head) => ({ total_count: list.length, check_runs: list.map((o, i) => ({ id: i + 1, app: { id: 15368 }, check_suite: { id: i + 1 }, head_sha: head, status: 'completed', conclusion: 'success', html_url: `https://example.test/run/${i + 1}`, ...o })) });
// prText: the runs of the check pr-text on the head.
export const world = ({ repo = 'o/r', number = 7, baseSha = BASE, extraBases = [], head, files = [{ filename: '.github/workflows/ci.yml', status: 'modified' }], map = MAP_TEXT, rule = RULE_TEXT, packTier = 'T1', body, ciConclusion = 'success', prText = [{ name: 'pr-text' }], jobs = {}, headCi = CI_TEXT, run = true, runs, timeline = [], canned = {} }) => {
  const tree = (side) => ({ truncated: false, tree: files.filter((f) => (side === 'head' ? f.status !== 'removed' : f.status !== 'added')).map((f) => ({ path: f.filename, mode: '100644', type: 'blob', sha: blobSha(`${side}:${f.filename}`), size: 1 })) });
  const R = `repos/${repo}`;
  const contents = (text) => ({ type: 'file', encoding: 'base64', content: b64(text) });
  const conclusions = Object.fromEntries(HEAVY.map((n) => [n, 'success']));
  Object.assign(conclusions, jobs);
  const runId = 5000 + number;
  // one run of ci.yml for this pull request and head (run: false for none); runs: [{ id, run_number, status, run_attempt, pull_requests, head_repository, jobs: { name: conclusion|null }, jobRecords }] replaces it
  const jobList = (id, attempt, byName) => [...Object.entries(byName), ['ci-summary', 'success']].filter(([, c]) => c !== null).map(([name, conclusion]) => ({ name, run_id: id, run_attempt: attempt, status: 'completed', conclusion }));
  const runList = runs ?? (run ? [{}] : []);
  const runRecords = runList.map((o, i) => ({ id: runId + i * 100, run_number: 1 + i, path: '.github/workflows/ci.yml', head_sha: head, status: 'completed', conclusion: 'success', event: 'pull_request', head_branch: `branch-${number}`, created_at: '2026-12-10T00:00:00Z', run_attempt: 1, head_repository: { full_name: repo }, ...o, jobs: undefined, jobRecords: undefined }));
  // the pull_requests of a run are filled in by the stub from the current pull requests (as GitHub does), unless a run sets them
  // timeline: the events of the pull request's timeline, paged by 100 (e.g. { event: 'base_ref_changed', created_at })
  const pages = Array.from({ length: Math.floor(timeline.length / 100) + 1 }, (_, i) => timeline.slice(i * 100, (i + 1) * 100));
  const timelineCanned = Object.fromEntries(pages.map((p, i) => [`${R}/issues/${number}/timeline?per_page=100&page=${i + 1}`, p]));
  const jobsCanned = Object.fromEntries(runList.map((o, i) => [`${R}/actions/runs/${runRecords[i].id}/jobs`, { total_count: (o.jobRecords ?? jobList(runRecords[i].id, runRecords[i].run_attempt, { ...conclusions, ...(o.jobs ?? {}) })).length, jobs: o.jobRecords ?? jobList(runRecords[i].id, runRecords[i].run_attempt, { ...conclusions, ...(o.jobs ?? {}) }) }]));
  return {
    pr: { state: 'open', head, body: body ?? packBody(head, packTier), changedFiles: files.length },
    canned: {
      [`${R}/compare/${baseSha}...${head}`]: { status: 'ahead', merge_base_commit: { sha: MERGE_BASE } },
      [`${R}/pulls/${number}/files`]: { lines: files.map((f) => ({ filename: f.filename, status: f.status, previous_filename: null, changes: f.changes ?? 1, patch: f.patch })) },
      [`${R}/git/trees/${head}`]: tree('head'),
      [`${R}/git/trees/${MERGE_BASE}`]: tree('base'),
      ...Object.fromEntries([baseSha, ...extraBases].flatMap((b) => [[`${R}/contents/.github/path-map.json?ref=${b}`, contents(map)], [`${R}/contents/.github/review-rule.json?ref=${b}`, contents(rule)], [`${R}/contents/.github/workflows/ci.yml?ref=${b}`, contents(CI_TEXT)]])),
      [`${R}/contents/.github/workflows/ci.yml?ref=${head}`]: contents(headCi),
      [`${R}/actions/runs?head_sha=${head}&event=pull_request&per_page=100`]: { workflow_runs: runRecords },
      ...jobsCanned,
      ...timelineCanned,
      [`${R}/commits/${head}`]: { sha: head, commit: { committer: { date: '2026-12-01T00:00:00Z' } } },
      [`${R}/commits/${head}/check-runs`]: checkRuns([{ name: 'ci-summary', conclusion: ciConclusion }, ...prText], head),
      ...canned,
    },
  };
};
