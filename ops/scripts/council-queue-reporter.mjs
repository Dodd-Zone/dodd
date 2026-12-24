#!/usr/bin/env node
// The council's reporter for the merge queue (docs/shipping.md, "Landing: merge queue"): the ONE
// thing that posts the required `dodd/council` status on merge-queue commits, from outside any
// workflow. It runs on the owner's machine from the installed core, as a scheduled, token-free Dodd
// job (modules/updates/jobs/council-queue-reporter), ships disabled, and posts with the installation
// token of the council GitHub App (lib/council.mjs, "The council app"): a status-only app that no
// authoring agent holds. The stage ruleset pins `dodd/council` to that app, so neither a PR's own
// workflow (it can edit ci.yml, so it can post whatever its token allows), nor a user with write
// access, nor an author's own app can satisfy the check.
//
//   node ops/scripts/council-queue-reporter.mjs [--repo <owner/name>] [--dry-run]
//   (repo: --repo, else DODD_COUNCIL_REPO / the module config councilRepo; the app: see lib/council.mjs)
//
// Each run lists the merge-queue entries of stage (GraphQL repository.mergeQueue, every page: baseCommit,
// headCommit, pullRequest, state), groups them by their group commit (headCommit), and judges each
// group with council-gate.mjs's judgeGroup over the same first-parent chain: every queue merge's
// second parent must be its PR's CURRENT head, the PR numbers the commits name must be exactly the
// ones the queue lists for the group, and that head must carry a council success from the app's bot,
// bound to that PR into stage, whose base is in the history it merged onto. It posts `dodd/council`
// success or failure on the group commit, and only when the app's newest status
// there does not already decide it (read again right before posting, so two runs at once cannot
// flip a failure back to success; the reverse is deliberately allowed: a success of the app on a group commit
// that is still queued is replaced by a failure when the council has revoked a PR's PASS since, because failure
// must win a race and nothing else re-reads the approval of a group that already holds a success). It never posts a
// failure on a group commit that has already landed: after the status re-read it asks whether the commit is already in
// `stage` (the tip of refs/heads/stage, resolved to a SHA first so a tag named `stage` cannot stand in for the branch; compare
// `<tip sha>...<group commit>` is behind or identical) and posts nothing when it is (a PR that merged
// while the group was judged no longer looks open to the judge, so it is not a failure of the group); a success skips
// that check, and a check that cannot be answered posts the failure anyway (a revocation must not wait for a retry
// while the group can still land; the run record's row says why the check failed). A merge in the seconds between
// that check and the post can still leave a red status on a landed commit, which nothing reads. A transient lookup failure posts nothing (the entry would be
// ejected for a hiccup) and the next run tries again, the queue waits up to its check timeout (60
// minutes in the ruleset); a permanent one (HTTP 404 or 422 on the PR or on the verdict's base commit; not on the
// group's commit listing, which is always retried) is a failure verdict. After posting, the status's creator must be the configured bot id: if it is not
// (the token belongs to another app), the run stops with that message and records it, and the next
// runs refuse to post until the configuration changes or last-run.json is deleted (no loop of wrong statuses);
// --dry-run ignores that marker and does not write the record. GitHub can need some seconds to show a new status: it is looked for again a few
// times, and one that stays away makes the group an error of this run only (the next run judges it again), since nothing is known about its creator.
// A run ends by itself before the scheduler would end it (RUN_MS): every call waits only as long as time is left, a withdrawn approval goes
// first, then the groups without a status, and a group for which no time is left gets the outcome `waiting` and is judged by the next run.
// The run asks GitHub one question (council-round.mjs, readRound). A group whose status is posted is not judged again while nothing in that
// answer has changed for it (the memory in queue-memory.json, not used by --dry-run); everything that is posted is read fresh first.
// Under the scheduler (DODD_WORKSPACE_ROOT) every run, failed ones too, writes its outcome, without any
// token, to <workspace>/.dodd/cache/council-queue-reporter/last-run.json (the job's declared output), and while it judges what it has done so far.
// After the queue, and only with a workspace, it carries a PASS over a clean merge of `stage` into an approved pull request
// (council-carry.mjs, which has the rule). When the machine switched it on (councilSmallChanges, off by default), it then approves
// small changes that need no review (council-small.mjs, which has that rule). These are the only statuses this script posts on a PR head. One that
// is refused or fails changes nothing for the queue and is not a failed run: that pull request waits for a review, as it did before.
// Exit 0 every group judged (or no group), 1 a lookup or post failed, 2 usage or no usable council app.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { isMainModule } from '../../packages/core-lib/src/is-main.mjs';
import { writeJsonAtomic } from '../../packages/core-lib/src/scheduler-lease.mjs';
import { maskSecrets } from '../../packages/core-lib/src/mask-secrets.mjs';
import { replaceTokens } from '../../packages/core-lib/src/token-shapes.mjs';
import { FETCH_MS, carryOnce } from './council-carry.mjs';
import { judgeGroup } from './council-gate.mjs';
import { codeVersion, digest, levelWith, openMemory, readMemory, readRound, sameFacts } from './council-round.mjs';
import { smallOnce } from './council-small.mjs';
import { attestPr } from './lib/council-pass.mjs';
import { INTEGRATION_BRANCH, REPO_RE, SHA_RE, appEnv, councilConfig, councilStatusOf, ghApi, postCouncilStatus, postedStatusOf, requireCouncilApp, trustedCouncilPass, trustedPosters, verifyBot } from './lib/council.mjs';
import { endBy } from './lib/gh.mjs';

const USAGE = 'usage: council-queue-reporter.mjs [--repo <owner/name>] [--dry-run]';
/** How long the identity of the council app counts as known. The creator of every posted status is still checked. */
const APP_MS = 60 * 60_000;
/** How long a run may wait, all in all, for GitHub to show what it posted. */
const WAIT_MS = 30_000;
/** The time of a run. The scheduler ends the job after two minutes (timeoutMin), wherever it is; by itself it ends before, with its record written. */
export const RUN_MS = 105_000;
/** Kept free at the end of a run: for the status of the group that was judged last, and of that for the post itself. */
const POST_MS = 15_000;
const LAST_MS = 7_000;
/** A group is started only with this much time to judge it, and may take that long: one that hangs leaves time for the others. The last one may take all that is left. */
const GROUP_MIN_MS = 20_000;
const GROUP_MAX_MS = 45_000;
/** Approvals are carried, and small changes looked at, only with this much time left and no group waiting. */
const SPARE_MS = FETCH_MS + 5_000;
/** A group that no run has reached for this long is a failure: the runs don't keep up. */
const LATE_MS = 5 * 60_000;
/** No small change is looked at this long after the start of a run. */
const SMALL_WINDOW_MS = 30_000;

/** The groups of the merge queue of <branch>, as readRound (council-round.mjs) gives them. Throws when the listing fails or is not complete. */
export const queueGroups = (repo, env, branch = INTEGRATION_BRANCH) => readRound(repo, env, { pulls: false, branch }).groups;

/** What to post for a group's verdict: { state, description }. The description is capped by postCouncilStatus. */
export const statusFor = (verdict) => ({ state: verdict.ok ? 'success' : 'failure', description: `merge group: ${verdict.summary}`.slice(0, 140) });

/**
 * The SHA of the tip of the branch <branch>, read from its fully qualified ref (git/ref/heads/<branch>), never from the bare
 * name: a tag with the branch's name must not stand in for it. Throws unless the answer is exactly that branch ref pointing
 * at a commit.
 */
export function branchTip(repo, branch, env) {
  const r = ghApi(`repos/${repo}/git/ref/heads/${branch}`, { env });
  const tip = r?.object?.sha;
  if (r?.ref !== `refs/heads/${branch}` || r?.object?.type !== 'commit' || !SHA_RE.test(tip ?? '')) throw new Error(`refs/heads/${branch} did not resolve to a commit`);
  return tip;
}

/**
 * Is the group commit already in the history of `stage` (the queue merged it)? The tip of refs/heads/stage is resolved to a
 * SHA first (branchTip), then `compare <tip>...<head>` is `behind` (the commit is an ancestor of the tip) or `identical` (it
 * is the tip). This is the only thing that proves a landed group, and it is
 * read right before posting a failure: the group is judged from the listing at the start of the run, and a PR that merges
 * between that listing and the judge's own lookups no longer looks like a queued one (GitHub drops it from its CI run's
 * pull_requests, so lib/ci-attest.mjs finds no run for it). A group that is merely not listed any more is NOT taken for landed
 * (it may have been ejected or the listing may be wrong: the failure is posted, on a commit nothing reads). Throws when the
 * lookup fails; the caller then posts the failure anyway.
 */
export function landedInStage(repo, head, env) {
  const tip = branchTip(repo, INTEGRATION_BRANCH, env);
  const r = ghApi(`repos/${repo}/compare/${tip}...${head}?per_page=1`, { env });
  return r?.status === 'behind' || r?.status === 'identical';
}

/**
 * Should the app post \`want\` over the newest dodd/council status \`cur\` of the group commit? Returns a reason to skip, or
 * null. The app's own failure is never overwritten by a success (a group that failed stays failed: a concurrent
 * run saw a revoked verdict first), and an identical verdict is not repeated. The reverse is allowed on purpose: the
 * group commit is immutable but the per-PR verdict is not, so a success of the app is replaced by a failure while
 * the group still waits in the queue (a FIX or HOLD posted on a PR head after the success revokes it); failure wins.
 * A failure judged on a group that already landed is kept off by landedInStage, not by this rule.
 */
export function skipReason(cur, botId, state, description) {
  if (!cur || cur.creatorId !== botId) return null;
  if (cur.state === state && cur.description === description) return 'unchanged';
  if (cur.state === 'failure' && state === 'success') return 'decided';
  return null;
}

// The word after "Bearer" or "token", except in a JSON parse error, which names one character (Unexpected token '<', ...).
const NAMED_VALUE = /\b(Unexpected token\s+(?:'.{1,2}'|\S)(?=,?(?:\s|$)))|\b(Bearer|token)\s+\S+/gi;

/** An error for the run record: its first line, secrets masked (the shared masker, and any word after "token"), capped at 200 characters. */
export const shortError = (e) => replaceTokens(maskSecrets(String(e?.message ?? e).split('\n')[0], () => '<redacted>'), () => '<redacted>', { loose: true })
  .replace(NAMED_VALUE, (all, parseError, word) => parseError ?? `${word} <redacted>`)
  .slice(0, 200);

/** A stable key of the app configuration (never the token): the fatal marker is only valid for the same one. */
export const configKey = (cfg) => crypto.createHash('sha256').update(JSON.stringify([cfg.appId, cfg.botId, cfg.bot, cfg.tokenCmd])).digest('hex').slice(0, 16);

export class FatalError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

/**
 * Which group goes first. 0: our success stands on it, but by the listing the approval no longer holds (a pull request is closed, goes into
 * another branch, has another head or no PASS); 1: our success, and the listing is not certain or shows something else than it was given for
 * (<changed>); 2: no status of ours, so the queue waits for it; 3: all others.
 */
function urgency(g, posters, botId, changed) {
  if (g.status?.creatorId !== botId) return 2;
  if (g.status.state !== 'success') return 3;
  if (!g.facts) return 1;
  const holds = g.facts.every((f) => f.state === 'open' && f.base === INTEGRATION_BRANCH && trustedCouncilPass(f.council, posters, f.number).ok) && g.facts.some((f) => f.head === g.merged);
  if (!holds) return 0;
  return changed ? 1 : 3;
}

/**
 * One pass. Returns { groups: [{ head, prs, outcome, state, description, latencySec }], failed, carries, small }; outcome is
 * posted | unchanged | decided | landed (a failure not posted: the group commit is already in stage) | would-post (dry run) | retry (a transient failure, nothing posted) | error |
 * waiting (no time in this run; the next one goes on there). The rows are in queue order; the work is done by urgency, and what an earlier run
 * could not finish comes after the others of its kind. <progress> gets { failed, groups } whenever a group is about to be judged, and after the last one.
 * `memory` (openMemory; none = everything is asked again) saves the work of a run in which nothing changed.
 * `carryDir` (the bare repository council-carry.mjs may use; none = no carrying) adds `carries`, its rows, and with cfg.smallChanges `small`, the rows of council-small.mjs.
 * Throws FatalError('wrong-token') when a status posted as the app was not created by the configured bot.
 */
export function reportOnce(options) {
  try {
    return pass(options);
  } finally {
    endBy();
  }
}
function pass({ repo, env, cfg, dryRun = false, now = () => Date.now(), judge = judgeGroup, carryDir = null, carry = carryOnce, small = smallOnce, memory = null, pause, progress = () => {} }) {
  const start = now();
  const left = () => start + RUN_MS - now();
  endBy(start + RUN_MS, now);
  const time = { ms: WAIT_MS };
  const readEnv = appEnv(env, cfg);
  const app = configKey(cfg);
  if (!memory?.recall('app', cfg.appId, app, APP_MS)) {
    verifyBot(cfg, readEnv);
    memory?.keep('app', cfg.appId, app, true);
  }
  const level = levelWith(memory);
  const round = readRound(repo, readEnv, { pulls: !!carryDir });
  const posters = trustedPosters(env, cfg);
  const out = round.groups.map((g) => ({ head: g.head, prs: g.prs, outcome: 'waiting', state: null, description: 'not finished in this run; the next one goes on here', latencySec: null }));
  let failed = false;
  const order = round.groups.map((g, i) => {
    const key = digest([g.base, g.facts]);
    const known = memory?.recall('groups', g.head, key);
    // Judged before with exactly these facts, and the status the app has there is still the one from then: nothing to do.
    const done = known && g.status?.creatorId === cfg.botId && g.status.state === known.status.state && g.status.description === known.status.description;
    return { g, row: out[i], key, done: done ? known.row : null, rank: urgency(g, posters, cfg.botId, !known && memory?.has('groups', g.head)), tried: memory?.recall('tried', g.head, app) ?? 0 };
  }).sort((a, b) => a.rank - b.rank || a.tried - b.tried);
  const last = order.findLast(({ g, done }) => !done && !g.baseConflict)?.g;
  for (const { g, row, key, done } of order) {
    if (g.baseConflict) {
      row.outcome = 'error';
      row.description = 'the queue entries of one group disagree on its base commit; nothing is posted';
      failed = true;
      continue;
    }
    if (done) {
      Object.assign(row, done);
      continue;
    }
    if (left() < POST_MS + GROUP_MIN_MS) continue;
    progress({ failed, groups: out });
    memory?.keep('tried', g.head, app, now());
    const from = now();
    endBy(Math.min(g === last ? Infinity : from + GROUP_MAX_MS, start + RUN_MS - POST_MS), now);
    // The end of the run cut this one off before its time was over, which says nothing about it: it waits, and doesn't lose its place.
    const cutOff = () => left() <= POST_MS && now() - from < GROUP_MAX_MS && (memory?.forget('tried', g.head), true);
    let verdict;
    try {
      verdict = judge({ repo, base: g.base, head: g.head, env: readEnv, posters, expected: g.prs, attest: (a) => attestPr({ ...a, tierOf: level }) });
    } catch (e) {
      // what escapes judgeGroup is the group's commit listing (the PR and base lookups are judged inside it):
      // even a 404 there may be a transient miss (a group commit not yet readable), so it posts nothing and retries
      if (cutOff()) continue;
      row.outcome = 'retry';
      row.description = e.message;
      failed = true;
      continue;
    }
    if (verdict.retry) {
      if (cutOff()) continue;
      row.outcome = 'retry';
      row.description = verdict.summary;
      failed = true;
      continue;
    }
    const { state, description } = statusFor(verdict);
    row.state = state;
    row.description = description;
    // <status>: what stands on the group commit now.
    const remember = (outcome, status) => {
      if (verdict.settled && sameFacts(g.facts, verdict.prs)) memory?.keep('groups', g.head, key, { row: { outcome, state, description }, status: { state: status.state, description: status.description } });
    };
    // The token belongs to another app: stop, and post nothing more until the configuration changes.
    const wrongApp = (s) => {
      row.outcome = 'error';
      row.description = `the status was created by ${s.creator ?? 'nobody'} (id ${s.creatorId ?? 'none'}), not the configured council app bot ${cfg.botId}`;
      failed = true;
      memory?.forget('app', cfg.appId);
      memory?.forget('unseen', g.head); // the stop is in last-run.json: once that is deleted, the next run posts with the token of then
      return new FatalError('wrong-token', `the token command's app is not the configured council app: ${row.description}. Fix DODD_COUNCIL_APP_TOKEN_CMD or DODD_COUNCIL_APP_BOT_ID; the reporter will not post again until the configuration changes or last-run.json is deleted`);
    };
    try {
      endBy(start + RUN_MS - LAST_MS, now);
      // read again right before posting: another run (or a revoked verdict) may have decided it meanwhile
      const cur = councilStatusOf(repo, g.head, readEnv);
      // what an earlier run posted here and could not see: it is there now, and somebody else created it
      const unseen = memory?.recall('unseen', g.head, app);
      if (unseen && cur && cur.creatorId !== cfg.botId && cur.state === unseen.state && cur.description === unseen.description) throw wrongApp(cur);
      const skip = skipReason(cur, cfg.botId, state, description);
      if (skip) {
        row.outcome = skip;
        memory?.forget('unseen', g.head);
        remember(skip, cur);
        continue;
      }
      // a failure is never posted on a group commit that already landed (a PR that merged while the group was judged no longer
      // looks open). Checked last, so only the post itself sits between the check and the write; a merge in those few seconds can
      // still leave a red status on a landed commit, which nothing reads (train.mjs reads PR heads). Only a compare that says
      // behind or identical skips the post: an error in the lookup, or a group that is merely not listed, posts the failure, since
      // holding back a revocation for a run could let the group land with a revoked PASS. A success skips the check.
      if (state === 'failure') {
        let landed = false;
        try {
          landed = landedInStage(repo, g.head, readEnv);
        } catch (e) {
          landed = false; // fail closed: an unanswered check is "not landed", so the failure is posted
          row.description = `${description} (landed check failed: ${shortError(e)})`;
        }
        if (landed) {
          row.outcome = 'landed';
          row.state = null;
          row.description = 'the group commit is already in stage: nothing is posted';
          continue;
        }
      }
      if (dryRun) {
        row.outcome = 'would-post';
        continue;
      }
      endBy(start + RUN_MS, now);
      postCouncilStatus(repo, g.head, state, description, { env: readEnv });
      memory?.keep('unseen', g.head, app, { state, description });
      time.ms = Math.min(time.ms, left());
      const mine = postedStatusOf(repo, g.head, readEnv, { before: cur, time, pause });
      if (!mine) throw new Error(`GitHub does not show the posted status (${state}) yet; the next run judges this group again`);
      if (mine.creatorId !== cfg.botId) throw wrongApp(mine);
      memory?.forget('unseen', g.head);
      row.outcome = 'posted';
      remember('unchanged', { state, description });
      if (g.committedAt && !Number.isNaN(Date.parse(g.committedAt))) row.latencySec = Math.round((now() - Date.parse(g.committedAt)) / 1000);
    } catch (e) {
      if (e instanceof FatalError) {
        e.groups = out;
        throw e;
      }
      row.outcome = 'error';
      row.description = e.message;
      failed = true;
    }
  }
  for (const { g, row } of order) {
    if (row.outcome === 'waiting') {
      const since = memory?.recall('waits', g.head, app) ?? now();
      memory?.keep('waits', g.head, app, since);
      if (now() - since < LATE_MS) continue;
      failed = true;
      row.description = `no run has finished this group for ${Math.round((now() - since) / 60_000)} minutes`;
    } else {
      memory?.forget('waits', g.head);
      if (!['retry', 'error'].includes(row.outcome)) memory?.forget('tried', g.head);
    }
  }
  if (last) progress({ failed, groups: out });
  endBy(start + RUN_MS, now);
  const spare = left() >= SPARE_MS && !out.some((row) => row.outcome === 'waiting');
  let carries = [];
  if (carryDir && !spare) carries = [{ number: null, head: null, from: null, outcome: 'waiting', reason: 'no time left in this run' }];
  else if (carryDir) {
    try {
      carries = carry({ repo, env: readEnv, cfg, posters, dir: carryDir, dryRun, pulls: round.pulls, tip: round.tip, memory, tierOf: level });
    } catch (e) {
      carries = [{ number: null, head: null, from: null, outcome: 'retry', reason: e.message }];
    }
    for (const c of carries) if (c.reason) c.reason = shortError(c.reason);
  }
  let smallRows = [];
  if (carryDir && cfg.smallChanges && spare) {
    try {
      smallRows = small({ repo, env: readEnv, cfg, dir: path.dirname(carryDir), dryRun, until: start + SMALL_WINDOW_MS });
    } catch (e) {
      smallRows = [{ number: null, head: null, outcome: 'retry', reason: e.message }];
    }
    for (const s of smallRows) if (s.reason) s.reason = shortError(s.reason);
  }
  // What has left the queue or is closed is forgotten.
  for (const kind of ['groups', 'tried', 'unseen', 'waits']) memory?.only(kind, round.groups.map((g) => g.head));
  memory?.only('levels', [...round.open, ...round.groups.flatMap((g) => g.prs)]);
  memory?.only('refused', round.open);
  return { groups: out, failed, carries, small: smallRows };
}

/** The memory of real runs for this workspace, repository, configuration and code. */
const memoryOf = (root, repo, cfg) => openMemory({ file: path.join(path.dirname(recordPath(root)), 'queue-memory.json'), owner: digest([repo, configKey(cfg), codeVersion(), process.env.DODD_REVIEW_TIER_FLOOR ?? '']) });
const recordPath = (root) => path.join(root, '.dodd', 'cache', 'council-queue-reporter', 'last-run.json');

/**
 * Write the outcome of a run (any run, failed ones too) under <root>/.dodd/cache/council-queue-reporter/last-run.json.
 * With <unfinished>, the time a run began that is still going on, the file holds the groups of that run, while at, failed, error and fatal
 * stay those of the last run that ended (a failure of this one counts at once). So a run that is cut leaves what it did, a slow one looks
 * like the run before it, and when every run is cut, `at` gets older and older.
 */
export function writeLastRun(root, repo, res, at = new Date(), unfinished = null) {
  const file = recordPath(root);
  const before = unfinished ? readMemory(file) : {};
  const last = before.repo === repo ? before : {};
  const rec = { at: last.at ?? at.toISOString(), repo, failed: !!(last.failed || res.failed), error: res.error ?? last.error ?? null, fatal: res.fatal ?? last.fatal ?? null, groups: res.groups ?? [], carries: res.carries ?? [], small: res.small ?? [], unfinished: unfinished?.toISOString() ?? null };
  try {
    writeJsonAtomic(file, rec);
  } catch (e) {
    if (unfinished) throw e;
    fs.writeFileSync(file, JSON.stringify(rec, null, 2) + '\n'); // a stop for good must not get lost because the file can't be replaced
  }
  return file;
}

/** The fatal marker of the last run for this configuration, or null. */
export function fatalMarker(root, key) {
  try {
    const rec = JSON.parse(fs.readFileSync(recordPath(root), 'utf8'));
    return rec?.fatal?.key === key ? rec.fatal : null;
  } catch {
    return null;
  }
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
  const root = process.env.DODD_WORKSPACE_ROOT || null;
  const began = new Date();
  const record = (repo, res, unfinished = null) => {
    if (!root || o.dryRun) return; // a dry run neither posts nor touches the record (it would erase a fatal marker)
    try {
      writeLastRun(root, repo, res, new Date(), unfinished);
    } catch (e) {
      console.error(`council-queue-reporter: could not write the run record (${e.message})`);
    }
  };
  const cfgAll = councilConfig(process.env);
  const repo = o.repo ?? cfgAll.repo;
  if (!REPO_RE.test(repo ?? '')) {
    console.error(`council-queue-reporter: no repository (--repo or DODD_COUNCIL_REPO, module config councilRepo)\n${USAGE}`);
    process.exit(2);
  }
  let cfg;
  try {
    cfg = requireCouncilApp(cfgAll);
  } catch (e) {
    console.error(`council-queue-reporter: ${e.message}`);
    record(repo, { failed: true, error: e.message });
    process.exit(2);
  }
  const key = configKey(cfg);
  const marker = root ? fatalMarker(root, key) : null;
  if (marker && o.dryRun) console.error(`council-queue-reporter: note: real runs are stopped by a recorded problem (${marker.message}); this dry run posts nothing and ignores it`);
  else if (marker) {
    console.error(`council-queue-reporter: not posting: ${marker.message} (recorded ${marker.at}). Change the council app configuration, or delete ${recordPath(root)} once it is fixed, to try again`);
    process.exit(1);
  }
  let res;
  try {
    res = reportOnce({ repo, env: process.env, cfg, dryRun: o.dryRun, progress: (done) => record(repo, done, began), memory: root && !o.dryRun ? memoryOf(root, repo, cfg) : null, carryDir: root && path.join(path.dirname(recordPath(root)), 'repo.git') });
  } catch (e) {
    console.error(`council-queue-reporter: ${e.message}`);
    if (e instanceof FatalError) record(repo, { failed: true, error: e.message, fatal: { code: e.code, key, at: new Date().toISOString(), message: e.message }, groups: e.groups ?? [] });
    else record(repo, { failed: true, error: e.message });
    process.exit(1);
  }
  record(repo, res);
  if (!res.groups.length) console.log(`council-queue-reporter: no merge-queue group on ${repo} (${INTEGRATION_BRANCH})`);
  for (const g of res.groups) {
    const prs = g.prs.length ? ` (${g.prs.map((n) => `#${n}`).join(', ')})` : '';
    const lat = g.latencySec != null ? `, ${g.latencySec}s after the group commit` : '';
    console.log(`council-queue-reporter: group ${g.head.slice(0, 7)}${prs}: ${g.outcome}${g.state ? ` ${g.state}` : ''}${lat}${g.description ? `: ${g.description}` : ''}`);
  }
  for (const c of res.carries) {
    console.log(`council-queue-reporter: ${c.number ? `#${c.number} at ${c.head.slice(0, 7)}, approved at ${c.from.slice(0, 7)}` : 'approvals to carry'}: ${c.outcome}${c.reason ? `: ${c.reason}` : ''}`);
  }
  for (const s of res.small) {
    console.log(`council-queue-reporter: ${s.number ? `#${s.number} at ${s.head.slice(0, 7)}` : 'small changes'}: ${s.outcome}${s.reason ? `: ${s.reason}` : ''}`);
  }
  process.exit(res.failed ? 1 : 0);
}
