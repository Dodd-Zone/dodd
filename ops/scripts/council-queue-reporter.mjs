#!/usr/bin/env node
// The council's reporter for the merge queue (docs/shipping.md, "Landing: merge queue"): the ONE
// thing that posts the required `dodd/council` status on merge-queue commits, from outside any
// workflow. It runs on the owner's machine as a scheduled, token-free Dodd job
// (modules/updates/jobs/council-queue-reporter), ships disabled, and posts with the installation
// token of the council GitHub App (lib/council.mjs, "The council app"). The stage ruleset pins
// `dodd/council` to that app, so neither a PR's own workflow (it can edit ci.yml, so it can post
// whatever its token allows) nor a user with write access can satisfy the check.
//
//   node ops/scripts/council-queue-reporter.mjs [--repo <owner/name>] [--dry-run]
//   (repo: --repo, else DODD_COUNCIL_REPO / the module config councilRepo)
//
// Each run lists the merge-queue entries of stage (GraphQL repository.mergeQueue: baseCommit,
// headCommit, pullRequest, state), groups them by their group commit (headCommit), and judges each
// group with council-gate.mjs's judgeGroup over the same first-parent chain: every queue merge's
// second parent must be its PR's CURRENT head, and that head must carry a council success from
// the app's bot, bound to that PR into stage, whose base is in the history it merged onto. It posts
// `dodd/council` success or failure on the group commit (never on a PR head), and only when the
// status differs from what the app already posted there. A failed lookup posts nothing (the entry
// would be ejected for a transient error) and the next run tries again; the queue waits up to its
// check timeout (60 minutes in the ruleset).
// Under the scheduler (DODD_WORKSPACE_ROOT) it also writes the run's outcome, without any token, to
// <workspace>/.dodd/cache/council-queue-reporter/last-run.json (the job's declared output).
// Exit 0 every group judged (or no group), 1 a lookup or post failed, 2 usage or no council app.
import fs from 'node:fs';
import path from 'node:path';
import { isMainModule } from '../../packages/core-lib/src/is-main.mjs';
import { runGh } from './lib/gh.mjs';
import { judgeGroup } from './council-gate.mjs';
import { INTEGRATION_BRANCH, REPO_RE, SHA_RE, appBotId, appEnv, councilConfig, councilStatusOf, postCouncilStatus } from './lib/council.mjs';

const USAGE = 'usage: council-queue-reporter.mjs [--repo <owner/name>] [--dry-run]';

const QUERY = 'query($owner:String!,$name:String!,$branch:String!){repository(owner:$owner,name:$name){mergeQueue(branch:$branch){entries(first:100){nodes{state baseCommit{oid} headCommit{oid committedDate} pullRequest{number}}}}}}';

/**
 * The groups of the merge queue of <branch>: [{ head, base, committedAt, prs: [n], states }], one per
 * distinct group commit (entries built into one group share it), in queue order. An entry without a
 * group commit yet is skipped. A repository with no merge queue gives []. Throws when gh fails.
 */
export function queueGroups(repo, env, branch = INTEGRATION_BRANCH) {
  const [owner, name] = repo.split('/');
  const r = runGh(['api', 'graphql', '-f', `query=${QUERY}`, '-f', `owner=${owner}`, '-f', `name=${name}`, '-f', `branch=${branch}`], { env, timeoutMs: 60_000 });
  if (r.status !== 0) throw new Error(`cannot list the merge queue: ${(r.stderr || '').split('\n')[0] || `gh exit ${r.status}`}`);
  let data;
  try {
    data = JSON.parse(r.stdout);
  } catch {
    throw new Error('cannot list the merge queue: unreadable output');
  }
  if (data?.errors?.length) throw new Error(`cannot list the merge queue: ${String(data.errors[0]?.message ?? 'GraphQL error').slice(0, 200)}`);
  const nodes = data?.data?.repository?.mergeQueue?.entries?.nodes ?? [];
  const groups = new Map();
  for (const n of nodes) {
    const head = n?.headCommit?.oid;
    const base = n?.baseCommit?.oid;
    if (!SHA_RE.test(head ?? '') || !SHA_RE.test(base ?? '')) continue;
    if (!groups.has(head)) groups.set(head, { head, base, committedAt: n.headCommit.committedDate ?? null, prs: [], states: [] });
    const g = groups.get(head);
    if (n.pullRequest?.number) g.prs.push(n.pullRequest.number);
    if (n.state) g.states.push(n.state);
  }
  return [...groups.values()];
}

/** What to post for a group's verdict: { state, description }. The description is capped by postCouncilStatus. */
export const statusFor = (verdict) => ({ state: verdict.ok ? 'success' : 'failure', description: `merge group: ${verdict.summary}`.slice(0, 140) });

/**
 * One pass. Returns { groups: [{ head, prs, outcome, state, description, latencySec }], failed }; outcome is
 * posted | unchanged | would-post (dry run) | retry (a lookup failed, nothing posted) | error.
 */
export function reportOnce({ repo, env, dryRun = false, now = () => Date.now(), judge = judgeGroup }) {
  const botId = appBotId(env);
  const readEnv = appEnv(env);
  const posters = new Set([botId]);
  const out = [];
  let failed = false;
  for (const g of queueGroups(repo, readEnv)) {
    const row = { head: g.head, prs: g.prs, outcome: null, state: null, description: null, latencySec: null };
    out.push(row);
    let verdict;
    try {
      verdict = judge({ repo, base: g.base, head: g.head, env: readEnv, posters });
    } catch (e) {
      row.outcome = 'retry';
      row.description = e.message;
      failed = true;
      continue;
    }
    if (verdict.retry) {
      row.outcome = 'retry';
      row.description = verdict.summary;
      failed = true;
      continue;
    }
    const { state, description } = statusFor(verdict);
    row.state = state;
    row.description = description;
    try {
      const cur = councilStatusOf(repo, g.head, readEnv);
      if (cur && cur.creatorId === botId && cur.state === state && cur.description === description) {
        row.outcome = 'unchanged';
        continue;
      }
      if (dryRun) {
        row.outcome = 'would-post';
        continue;
      }
      postCouncilStatus(repo, g.head, state, description, { env: readEnv });
      row.outcome = 'posted';
      if (g.committedAt && !Number.isNaN(Date.parse(g.committedAt))) row.latencySec = Math.round((now() - Date.parse(g.committedAt)) / 1000);
    } catch (e) {
      row.outcome = 'error';
      row.description = e.message;
      failed = true;
    }
  }
  return { groups: out, failed };
}

/** Write the outcome of a run under <root>/.dodd/cache/council-queue-reporter/last-run.json. Returns the path. */
export function writeLastRun(root, repo, res, at = new Date()) {
  const dir = path.join(root, '.dodd', 'cache', 'council-queue-reporter');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'last-run.json');
  fs.writeFileSync(file, JSON.stringify({ at: at.toISOString(), repo, failed: res.failed, groups: res.groups }, null, 2) + '\n');
  return file;
}

if (isMainModule(import.meta.url)) {
  const argv = process.argv.slice(2);
  const o = { repo: null, dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--repo') o.repo = argv[++i];
    else if (argv[i] === '--dry-run') o.dryRun = true;
    else {
      console.error(`council-queue-reporter: unknown argument ${argv[i]}\n${USAGE}`);
      process.exit(2);
    }
  }
  const repo = o.repo ?? councilConfig(process.env).repo;
  if (!REPO_RE.test(repo ?? '')) {
    console.error(`council-queue-reporter: no repository (--repo or DODD_COUNCIL_REPO, module config councilRepo)\n${USAGE}`);
    process.exit(2);
  }
  let res;
  try {
    res = reportOnce({ repo, env: process.env, dryRun: o.dryRun });
  } catch (e) {
    const usage = /council app|token command|not a bot|not a token|bot account/.test(e.message);
    console.error(`council-queue-reporter: ${e.message}`);
    process.exit(usage ? 2 : 1);
  }
  if (process.env.DODD_WORKSPACE_ROOT) {
    try {
      writeLastRun(process.env.DODD_WORKSPACE_ROOT, repo, res);
    } catch (e) {
      console.error(`council-queue-reporter: could not write the run record (${e.message})`);
    }
  }
  if (!res.groups.length) console.log(`council-queue-reporter: no merge-queue group on ${repo} (${INTEGRATION_BRANCH})`);
  for (const g of res.groups) {
    const prs = g.prs.length ? ` (${g.prs.map((n) => `#${n}`).join(', ')})` : '';
    const lat = g.latencySec != null ? `, ${g.latencySec}s after the group commit` : '';
    console.log(`council-queue-reporter: group ${g.head.slice(0, 7)}${prs}: ${g.outcome}${g.state ? ` ${g.state}` : ''}${lat}${g.description ? `: ${g.description}` : ''}`);
  }
  process.exit(res.failed ? 1 : 0);
}
