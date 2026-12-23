// Approve a small change without a review (docs/shipping.md, "Small changes without a review"). council-queue-reporter.mjs calls smallOnce
// after the queue and the carried approvals, and only when the machine has switched it on (councilSmallChanges, off by default).
//
// The head of a pull request gets the status "small change, no review needed" only when all of this holds; anything else, and any lookup
// that fails, posts nothing and says why:
//   - it is open, no draft, goes into `stage`, comes from this repository and has no dodd/council status at all (a FIX or HOLD stays);
//   - review-tier.mjs says that it needs no review, with the rule of its base commit (lib/review-gate.mjs);
//   - no check on the head is running or red, and ci-summary, leak-scan and pr-text succeeded there as jobs of GitHub Actions;
//   - when every CI group was needed, each heavy job really ran (lib/ci-attest.mjs), as for a reviewed pull request;
//   - the content check of this machine (council-scan.mjs) is clean for exactly this head and base;
//   - this checkout does not hold the head, and head, base and the missing status are read again right before the post.
import fs from 'node:fs';
import path from 'node:path';
import { writeJsonAtomic } from '../../packages/core-lib/src/scheduler-lease.mjs';
import { noVerdict } from './council-carry.mjs';
import { attestHeavyJobs } from './lib/ci-attest.mjs';
import { computeTier, runsFromHead } from './lib/council-pass.mjs';
import { scanPullRequest, scanRefusal } from './lib/council-scan.mjs';
import { COUNCIL_CONTEXT, INTEGRATION_BRANCH, SHA_RE, councilStatusOf, ghApi, postCouncilStatus, prNow, smallChangeText } from './lib/council.mjs';
import { runGh } from './lib/gh.mjs';

/** The checks that must have succeeded on the head, and the app that runs them. */
export const NEEDED_CHECKS = ['ci-summary', 'leak-scan', 'pr-text'];
const ACTIONS_APP = 15368;
// A pull request that needs a review is asked about again when it changes; one whose checks are not green, or that failed otherwise, later.
const CHECKS_MS = 2 * 60_000;
const AGAIN_MS = 10 * 60_000;
// The job ends after two minutes: these two and the start limit of the reporter fit into that.
const TIER_MS = 20_000;
const SCAN_MS = 45_000;
const QUERY = `query($owner:String!,$name:String!,$branch:String!){repository(owner:$owner,name:$name){pullRequests(first:100,states:OPEN,baseRefName:$branch,orderBy:{field:UPDATED_AT,direction:DESC}){nodes{number isDraft isCrossRepository updatedAt headRefOid baseRefOid commits(last:1){nodes{commit{oid status{context(name:"${COUNCIL_CONTEXT}"){state}}}}}}}}}`;

/** The open pull requests into `stage` that could get the status: [{ number, head, key }]. Throws when gh fails. */
export function openCandidates(repo, env) {
  const [owner, name] = repo.split('/');
  const r = runGh(['api', 'graphql', '-f', `query=${QUERY}`, '-f', `owner=${owner}`, '-f', `name=${name}`, '-f', `branch=${INTEGRATION_BRANCH}`], { env });
  if (r.status !== 0) throw new Error(`cannot list the open pull requests: ${(r.stderr || '').split('\n')[0] || `gh exit ${r.status}`}`);
  const data = JSON.parse(r.stdout);
  if (data?.errors?.length || !Array.isArray(data?.data?.repository?.pullRequests?.nodes)) throw new Error('cannot list the open pull requests: unreadable answer');
  return data.data.repository.pullRequests.nodes.flatMap((n) => {
    const c = n?.commits?.nodes?.[0]?.commit;
    const ready = Number.isInteger(n?.number) && n.isDraft === false && n.isCrossRepository === false && SHA_RE.test(n.headRefOid ?? '') && c?.oid === n.headRefOid && !c.status?.context;
    return ready ? [{ number: n.number, head: n.headRefOid, key: `${n.headRefOid} ${n.baseRefOid} ${n.updatedAt}` }] : [];
  });
}

/** Why the checks on <head> do not allow it, or null. The newest run of a check counts. */
export function checksProblem(repo, head, env) {
  const r = ghApi(`repos/${repo}/commits/${head}/check-runs?per_page=100`, { env });
  if (!Array.isArray(r?.check_runs) || r.check_runs.length !== r.total_count) throw new Error('cannot read every check of the head');
  const last = new Map();
  for (const c of r.check_runs) {
    const id = `${c.app?.id} ${c.name}`;
    if (!last.has(id) || last.get(id).id < c.id) last.set(id, c);
  }
  const red = [...last.values()].find((c) => c.status !== 'completed' || !['success', 'skipped', 'neutral'].includes(c.conclusion));
  if (red) return `the check ${red.name} is ${red.conclusion ?? red.status}`;
  const missing = NEEDED_CHECKS.find((name) => last.get(`${ACTIONS_APP} ${name}`)?.conclusion !== 'success');
  return missing ? `the check ${missing} did not succeed` : null;
}

const readMemory = (file) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) ?? {};
  } catch {
    return {};
  }
};

/**
 * One pass. Returns [{ number, head, outcome, reason }] for each pull request that was looked at: approved | would-approve (dry run) |
 * review (it needs one) | waiting (something was not ready) | retry (a lookup failed). <dir> holds small-changes.json, the answers that need
 * not be asked again. No new one starts after <until>. Throws only when the listing fails.
 */
export function smallOnce({ repo, env, cfg, dir, dryRun = false, until = Infinity, now = Date.now, tierOf = (r, n, e) => computeTier(r, n, e, { timeoutMs: TIER_MS }), scan = scanPullRequest, attest = attestHeavyJobs, holdsHead = runsFromHead }) {
  const file = path.join(dir, 'small-changes.json');
  const memory = dryRun ? {} : readMemory(file);
  const next = {};
  const save = (all) => { if (!dryRun) writeJsonAtomic(file, all); };
  const rows = [];
  for (const { number, head, key } of openCandidates(repo, env)) {
    const known = memory[number];
    if (known?.key === key && (known.again === null || now() < known.again)) {
      next[number] = known;
      continue;
    }
    if (now() > until) continue;
    const row = { number, head, outcome: 'waiting', reason: null };
    rows.push(row);
    let wait = AGAIN_MS;
    // Saved before and after each one: a run that is ended does not start with the same pull request again.
    next[number] = { key, again: now() + wait };
    save({ ...memory, ...next });
    try {
      row.reason = checksProblem(repo, head, env);
      if (row.reason) {
        wait = CHECKS_MS;
        continue;
      }
      const c = tierOf(repo, number, env);
      const read = () => {
        const p = prNow(repo, number, env);
        return p.state === 'open' && p.base === INTEGRATION_BRANCH && p.head === head && p.baseSha === c.baseSha && noVerdict(repo, head, env);
      };
      if (c.headSha !== head) row.reason = 'it has another head now';
      else if (c.review !== 'none') Object.assign(row, { outcome: 'review', reason: c.reasons[0] });
      else if (holdsHead(head)) row.reason = 'this checkout holds its head: the job has to run from the installed core';
      if (!row.reason) {
        const a = attest({ repo, number, headSha: head, baseSha: c.baseSha, ci: c.ci, env });
        if (!a.ok) row.reason = a.why;
      }
      row.reason ??= scanRefusal(scan({ repo, pr: number, head, env, timeoutMs: SCAN_MS }), { head, baseSha: c.baseSha });
      if (!row.reason && !read()) row.reason = 'it changed, or got a verdict, while it was checked';
      if (!row.reason && dryRun) row.outcome = 'would-approve';
      else if (!row.reason) {
        postCouncilStatus(repo, head, 'success', smallChangeText(number, c.baseSha), { env });
        if (councilStatusOf(repo, head, env)?.creatorId !== cfg.botId) throw new Error('the posted status is not the council app\'s');
        row.outcome = 'approved';
      }
    } catch (e) {
      Object.assign(row, { outcome: 'retry', reason: String(e?.message ?? e).split('\n')[0] });
    } finally {
      next[number] = { key, again: row.outcome === 'review' ? null : now() + wait };
      save({ ...memory, ...next });
    }
  }
  save(next); // without the pull requests that are closed
  return rows;
}
