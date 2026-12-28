#!/usr/bin/env node
// Self-test for council-queue-reporter.mjs: the merge-queue listing, the verdict it posts on a
// group commit (as the council app, with the app's token), idempotence, no post on a transient
// failure, and the job definition. gh is a stub over a JSON state file (fixtures/council-gh-stub.mjs).
//
//   node ops/scripts/council-queue-reporter.selftest.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { configKey, landedInStage, queueGroups, shortError, skipReason, statusFor } from './council-queue-reporter.mjs';
import { appEnv, councilConfig } from './lib/council.mjs';
import { world as prWorld } from './fixtures/council-pr-world.mjs';
import { APP_TOKEN, leftOf, LOOSE_TOKENS, unmasked } from '../../packages/core-lib/src/fixtures/app-token.mjs';
import { shownSecrets } from '../../packages/core-lib/src/fixtures/secret-texts.mjs';
import { scaling } from '../../packages/core-lib/src/scaling-cost.mjs';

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

const sha = (c) => c.repeat(40);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'council-reporter-selftest-'));
process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true })); // a failure, a throw or process.exit leaves nothing behind
const stateFile = path.join(tmp, 'state.json');
const TOKEN = 'ghs_selftesttoken0123456789';
const tokenScript = path.join(tmp, 'token.mjs');
fs.writeFileSync(tokenScript, `process.stdout.write('${TOKEN}\\n');`);
const base = { ...process.env, DODD_GH_BIN: path.join(HERE, 'fixtures', 'council-gh-stub.mjs'), STUB_STATE: stateFile, STUB_TOKEN: TOKEN, STUB_USERS_NEED_TOKEN: '1', DODD_COUNCIL_APP_ID: '9001', DODD_COUNCIL_APP_BOT_ID: '5001', DODD_COUNCIL_APP_BOT: 'council-app[bot]', DODD_COUNCIL_APP_TOKEN_CMD: JSON.stringify([process.execPath, tokenScript]) };
for (const k of ['GH_TOKEN', 'GITHUB_TOKEN', 'DODD_GH_ACCOUNTS', 'STUB_FAIL', 'DODD_MODULE_CONFIG', 'DODD_COUNCIL_REPO', 'DODD_COUNCIL_AUTHOR_APP_ID', 'DODD_WORKSPACE_ROOT', 'STUB_CREATOR', 'STUB_CREATOR_ID']) delete base[k];
const put = (st) => fs.writeFileSync(stateFile, JSON.stringify({ posts: [], statuses: {}, subjects: [], prs: {}, ...st }));
const get = () => JSON.parse(fs.readFileSync(stateFile, 'utf8'));
const run = (args, env = {}) => spawnSync(process.execPath, [path.join(HERE, 'council-queue-reporter.mjs'), ...args], { encoding: 'utf8', env: { ...base, ...env } });
const REPO = 'o/r';
const badTokenScript = path.join(tmp, 'badtoken.mjs');
fs.writeFileSync(badTokenScript, 'process.exit(1);');

// A queue of two groups on stage: group 1 = PR 12 on the stage tip GB; group 2 = PR 9 stacked on group 1.
const GB = sha('c');
const G1 = sha('d');
const G2 = sha('f');
const TIP = sha('e'); // the tip of refs/heads/stage (git/ref/heads/stage): the landed check compares against this SHA, never the bare name
const PIN = (n, at = GB) => [{ context: 'dodd/council', state: 'success', description: `PASS T1 pr=${n} base=stage@${at}`, creator: { login: 'council-app[bot]', id: 5001 } }];
// each PR's API surface for the attestation (a ci.yml change, so every group, with every heavy job green): fixtures/council-pr-world.mjs
const w12 = prWorld({ number: 12, head: sha('1'), extraBases: [GB] });
const w9 = prWorld({ number: 9, head: sha('2'), extraBases: [GB] });
const world = ({ canned = {}, ...extra } = {}) => ({
  canned: { ...w12.canned, ...w9.canned, ...canned },
  commits: [
    { sha: sha('1'), parents: [GB], subject: 'PR 12: a change' },
    { sha: G1, parents: [GB, sha('1')], subject: 'Merge pull request #12 from o/x' },
    { sha: sha('2'), parents: [GB], subject: 'PR 9: a change' },
    { sha: G2, parents: [G1, sha('2')], subject: 'Merge pull request #9 from o/y' },
  ].map((c) => ({ sha: c.sha, parents: c.parents, subject: c.subject })),
  prs: { 12: w12.pr, 9: w9.pr },
  statuses: { [sha('1')]: PIN(12), [sha('2')]: PIN(9) },
  refs: { 'heads/stage': TIP },
  queue: [
    { state: 'AWAITING_CHECKS', baseCommit: { oid: GB }, headCommit: { oid: G1, committedDate: new Date(Date.now() - 12_000).toISOString() }, pullRequest: { number: 12 } },
    { state: 'QUEUED', baseCommit: { oid: G1 }, headCommit: { oid: G2, committedDate: new Date(Date.now() - 7_000).toISOString() }, pullRequest: { number: 9 } },
  ],
  ...extra,
});

// --- the listing
put(world());
const env = appEnv(base, councilConfig(base));
let groups = queueGroups(REPO, env);
check('queueGroups: one group per group commit, in queue order, with base, head and the PRs', groups.length === 2 && groups[0].head === G1 && groups[0].base === GB && groups[0].prs.join() === '12' && groups[1].head === G2 && groups[1].base === G1, groups);
put(world({ queue: [{ state: 'QUEUED', baseCommit: { oid: GB }, headCommit: { oid: G1, committedDate: null }, pullRequest: { number: 12 } }, { state: 'QUEUED', baseCommit: { oid: GB }, headCommit: { oid: G1, committedDate: null }, pullRequest: { number: 9 } }, { state: 'QUEUED', baseCommit: null, headCommit: null, pullRequest: { number: 5 } }] }));
groups = queueGroups(REPO, env);
check('queueGroups: entries of one group share it (both PRs listed); an entry with no group commit yet is skipped', groups.length === 1 && groups[0].prs.join() === '12,9', groups);
put(world({ queue: null }));
check('queueGroups: a repository with no merge queue has no group', queueGroups(REPO, env).length === 0);
put(world());
let err = null;
try { queueGroups(REPO, { ...env, STUB_FAIL: 'graphql' }); } catch (e) { err = e.message; }
check('queueGroups: a failed listing throws (nothing is posted for it)', /cannot list the merge queue/.test(err ?? ''), err);

// --- a pass: both groups pass, success is posted on each group commit, as the app, with its token
put(world());
let r = run(['--repo', REPO]);
let st = get();
check('both groups pass: exit 0, a success on each group commit (never on a PR head)', r.status === 0 && st.posts.length === 2 && st.posts.every((p) => p.state === 'success' && p.context === 'dodd/council') && st.posts[0].sha === G1 && st.posts[1].sha === G2 && !st.posts.some((p) => p.sha === sha('1') || p.sha === sha('2')), { r, posts: st.posts });
check('the posts carry the app token (the stub refuses any other), which is never printed', st.posts.every((p) => p.token === true) && !r.stdout.includes(TOKEN) && !r.stderr.includes(TOKEN), r);
check('the description names the PRs and fits 140 characters', /merge group: council PASS on #12/.test(st.posts[0].description) && /#12, #9|#9/.test(st.posts[1].description) && st.posts.every((p) => p.description.length <= 140), st.posts.map((p) => p.description));
check('the output names each group, the outcome and the latency after the group commit', /group dddddddd?\S* ?\(#12\): posted success, \d+s after the group commit/.test(r.stdout.replace(/ddddddd/, 'dddddddd')) || /group ddddddd \(#12\): posted success, \d+s after the group commit/.test(r.stdout), r.stdout);
// idempotent: the next run posts nothing
r = run(['--repo', REPO]);
check('a second run posts nothing (the app already reported the same verdict)', r.status === 0 && get().posts.length === 2 && /unchanged success/.test(r.stdout), { r, posts: get().posts.length });

// GitHub's comparison of an old base with stage: over 1 MB, the default limit of spawnSync
const LARGE = { STUB_COMPARE_BYTES: String(3 * 1024 * 1024) };
put(world());
r = run(['--repo', REPO], LARGE);
check('a comparison of 3 MB: both groups are judged and get their success', r.status === 0 && get().posts.length === 2 && get().posts.every((p) => p.state === 'success'), { out: r.stdout, posts: get().posts });
put(world({ compare: { [`${TIP}...${G1}`]: 'behind' } }));
check('a comparison of 3 MB: the landed check reads its answer', (() => { try { return landedInStage(REPO, G1, { ...env, ...LARGE }); } catch (e) { return e.message; } })() === true);

// --- a failure: PR 9 was pushed after its PASS
put(world({ prs: { 12: w12.pr, 9: { ...w9.pr, head: sha('7') } } }));
r = run(['--repo', REPO]);
st = get();
check('a PR pushed after the group took it: success on the first group, failure naming it on the second', r.status === 0 && st.posts.length === 2 && st.posts[0].state === 'success' && st.posts[1].state === 'failure' && /#9 was merged at 2222222 but its head is now 7777777/.test(st.posts[1].description), { r, posts: st.posts });
put(world({ statuses: { [sha('1')]: PIN(12), [sha('2')]: [{ ...PIN(9)[0], creator: { login: 'mallory', id: 777 } }] } }));
r = run(['--repo', REPO]);
check('a PASS posted by someone else than the council app (a user with write access): failure on that group', get().posts[1]?.state === 'failure' && /who is not the council app/.test(get().posts[1]?.description), get().posts);
put(world({ statuses: { [sha('1')]: PIN(12), [sha('2')]: [{ ...PIN(9)[0], creator: { login: 'github-actions[bot]', id: 41898282 } }] } }));
r = run(['--repo', REPO]);
check('a PASS posted by a workflow (github-actions[bot], a PR\'s own pull_request run): failure on that group', get().posts[1]?.state === 'failure' && /posted by github-actions\[bot\]|not the council app/.test(get().posts[1]?.description), get().posts);
put(world({ statuses: { [sha('1')]: PIN(12), [sha('2')]: PIN(12) } }));
r = run(['--repo', REPO]);
check('a PASS copied from another PR: failure', get().posts[1]?.state === 'failure' && /given to PR #12, not #9/.test(get().posts[1]?.description), get().posts);
put(world({ statuses: { [sha('1')]: PIN(12), [sha('2')]: [] } }));
r = run(['--repo', REPO]);
check('a head with no council status (a PR whose workflow was edited to skip the council): failure, even though its own CI is green', get().posts[1]?.state === 'failure' && /has no dodd\/council status/.test(get().posts[1]?.description), get().posts);

// --- a transient failure posts nothing and exits 1
put(world());
r = run(['--repo', REPO], { STUB_FAIL: 'pulls/9' });
check('a failed PR lookup: nothing posted for that group, exit 1, said retry', r.status === 1 && get().posts.length === 1 && get().posts[0].sha === G1 && /group fffffff \(#9\): retry/.test(r.stdout), { r, posts: get().posts });
put(world());
r = run(['--repo', REPO], { STUB_FAIL: 'graphql' });
check('a failed queue listing: nothing posted, exit 1', r.status === 1 && get().posts.length === 0, r);
put(world());
r = run(['--repo', REPO], { STUB_FAIL: 'statuses/' });
check('a failed status POST: exit 1 and said so', r.status === 1 && /error/.test(r.stdout), r);

// --- the app and the arguments
put(world());
r = run(['--repo', REPO], { DODD_COUNCIL_APP_TOKEN_CMD: '' });
check('no app token command: exit 2, nothing posted', r.status === 2 && get().posts.length === 0 && /no council app token command/.test(r.stderr), r);
r = run(['--repo', REPO], { DODD_COUNCIL_APP_BOT: '' });
check('no app bot: exit 2, nothing posted', r.status === 2 && get().posts.length === 0, r);
r = run(['--repo', REPO], { DODD_COUNCIL_APP_ID: '' });
check('no app id (there is no default app): exit 2, nothing posted', r.status === 2 && get().posts.length === 0 && /no council app is configured \(DODD_COUNCIL_APP_ID/.test(r.stderr), r);
r = run(['--repo', REPO], { DODD_COUNCIL_APP_BOT_ID: '' });
check('no bot id: exit 2, nothing posted', r.status === 2 && get().posts.length === 0 && /DODD_COUNCIL_APP_BOT_ID/.test(r.stderr), r);
r = run(['--repo', REPO], { DODD_COUNCIL_AUTHOR_APP_ID: '9001' });
check('the council app is the authoring app (ids equal): refused, exit 2, nothing posted', r.status === 2 && get().posts.length === 0 && /authoring agents' app/.test(r.stderr), r);
r = run(['--repo', REPO], { DODD_COUNCIL_AUTHOR_APP_ID: '4242' });
check('a different authoring app id does not block it', r.status === 0 && get().posts.length === 2, { r, posts: get().posts.length });
put(world());
r = run(['--repo', REPO], { DODD_COUNCIL_APP_BOT_ID: '5002' });
check('the configured bot id is not the bot account\'s id (looked up with the app token): refused, nothing posted, exit 1', r.status === 1 && get().posts.length === 0 && /has user id 5001, not the configured DODD_COUNCIL_APP_BOT_ID 5002/.test(r.stderr), r);
put(world({ users: { 'council-app[bot]': { id: 5001, type: 'User' } } }));
r = run(['--repo', REPO]);
check('the configured login is not a bot account: refused, nothing posted', r.status === 1 && get().posts.length === 0 && /is not a bot account/.test(r.stderr), r);
put(world());
r = run([]);
check('no repository: exit 2', r.status === 2 && /no repository/.test(r.stderr), r);
r = run([], { DODD_MODULE_CONFIG: JSON.stringify({ councilRepo: REPO, councilAppId: '9001', councilAppBotId: '5001', councilAppBot: 'council-app[bot]', councilAppTokenCommand: [process.execPath, tokenScript] }), DODD_COUNCIL_APP_ID: '', DODD_COUNCIL_APP_BOT_ID: '', DODD_COUNCIL_APP_BOT: '', DODD_COUNCIL_APP_TOKEN_CMD: '' });
check('the scheduler passes the repository, the app id, the bot id and login and the token command in the module config', r.status === 0 && get().posts.length === 2, { r, posts: get().posts.length });
put(world());
r = run(['--repo', REPO, '--dry-run']);
check('--dry-run decides and posts nothing', r.status === 0 && get().posts.length === 0 && /would-post success/.test(r.stdout), r);
const ws = path.join(tmp, 'ws');
fs.mkdirSync(ws);
put(world());
r = run(['--repo', REPO], { DODD_WORKSPACE_ROOT: ws });
const rec = JSON.parse(fs.readFileSync(path.join(ws, '.dodd', 'cache', 'council-queue-reporter', 'last-run.json'), 'utf8'));
check('under the scheduler the run is recorded without a token (the job\'s declared output)', r.status === 0 && rec.repo === REPO && rec.failed === false && rec.groups.length === 2 && !JSON.stringify(rec).includes(TOKEN) && /council-queue-reporter\/last-run\.json/.test(fs.readFileSync(path.join(HERE, '..', '..', 'modules', 'updates', 'jobs', 'council-queue-reporter', 'config.yaml'), 'utf8')), { r, rec });
check('an unknown argument is a usage error', run(['--repo', REPO, '--force']).status === 2);
check('statusFor: success or failure with the verdict summary', statusFor({ ok: true, summary: 'council PASS on #1' }).state === 'success' && statusFor({ ok: false, summary: 'x' }).state === 'failure' && statusFor({ ok: false, summary: 'y'.repeat(300) }).description.length === 140);

// --- paging: every page of entries is read; a queue too long to read fails closed
const one = (n, head, base, pr) => ({ state: 'QUEUED', baseCommit: { oid: base }, headCommit: { oid: head, committedDate: null }, pullRequest: { number: pr } });
put(world({ queue: undefined, queuePages: [[one(0, G1, GB, 12)], [one(0, G2, G1, 9)]] }));
r = run(['--repo', REPO]);
check('entries on a second page are judged too (hasNextPage / endCursor)', r.status === 0 && get().posts.length === 2 && get().graphqlCalls >= 2, { r, calls: get().graphqlCalls });
put(world({ queue: undefined, queuePages: Array.from({ length: 25 }, () => [one(0, G1, GB, 12)]) }));
r = run(['--repo', REPO]);
check('a queue longer than the page limit fails closed: nothing posted, exit 1', r.status === 1 && get().posts.length === 0 && /more than 20 pages/.test(r.stderr), r);

// --- a group of two PRs (both merged onto the same base): the queue's PR list must equal the commits' PR numbers
const two = (extra = {}) => world({ queue: [one(0, G2, GB, 12), one(0, G2, GB, 9)], ...extra });
put(two());
r = run(['--repo', REPO]);
check('a two-PR group with the same PRs in the queue and in the commits passes', r.status === 0 && get().posts.length === 1 && get().posts[0].sha === G2 && get().posts[0].state === 'success', { r, posts: get().posts });
put(two({ queue: [one(0, G2, GB, 12)] }));
r = run(['--repo', REPO]);
check('a commit naming a PR the queue does not list for the group (a spoofed subject): failure on the group', get().posts[0]?.state === 'failure' && /PR #9, which the merge queue does not list/.test(get().posts[0]?.description), { r, posts: get().posts });
put(two({ queue: [one(0, G2, GB, 12), one(0, G2, GB, 9), one(0, G2, GB, 4)] }));
r = run(['--repo', REPO]);
check('a PR the queue lists but no commit merges: failure on the group', get().posts[0]?.state === 'failure' && /lists PR #4 for this group/.test(get().posts[0]?.description), { r, posts: get().posts });
put(two({ queue: [one(0, G2, GB, 12), one(0, G2, G1, 9)] }));
r = run(['--repo', REPO]);
check('entries of one group that disagree on its base: nothing posted, exit 1', r.status === 1 && get().posts.length === 0 && /disagree on its base/.test(r.stdout), r);

// --- the attestation of the heavy jobs: a PASS is posted on a group only when every PR that needed every group has them green
const jobsOf = (n, head, jobs) => prWorld({ number: n, head, extraBases: [GB], jobs }).canned;
put(world({ canned: jobsOf(9, sha('2'), { 'checks-scripts': 'skipped' }) }));
r = run(['--repo', REPO]);
st = get();
check('a PR with a skipped heavy job (every group required): its group gets a failure, the group without it a success', r.status === 0 && st.posts.length === 2 && st.posts.find((p) => p.sha === G1)?.state === 'success' && st.posts.find((p) => p.sha === G2)?.state === 'failure' && /#9 heavy jobs are not attested: .*checks-scripts: skipped/.test(st.posts.find((p) => p.sha === G2).description), { r, posts: st.posts });
put(world({ canned: jobsOf(12, sha('1'), { 'dashboard-e2e': 'cancelled' }) }));
r = run(['--repo', REPO]);
st = get();
check('a cancelled heavy job in the first group: that group gets a failure naming it', st.posts.find((p) => p.sha === G1)?.state === 'failure' && /dashboard-e2e: cancelled/.test(st.posts.find((p) => p.sha === G1).description), { r, posts: st.posts });
put(world({ canned: { [`repos/${REPO}/actions/runs/${5000 + 12}/jobs`]: { fail: 'HTTP 500: stub failure' } } }));
r = run(['--repo', REPO]);
st = get();
check('an Actions API lookup that fails is a retry: nothing is posted for that group', r.status === 1 && !st.posts.some((p) => p.sha === G1) && /group ddddddd.*retry/.test(r.stdout), { r, posts: st.posts });

// --- permanent lookup errors are a verdict; transient ones post nothing
put(world({ prs: { 12: w12.pr } }));
r = run(['--repo', REPO]);
check('a PR that cannot be found (HTTP 404) is a failure verdict on its group, not a retry', get().posts.some((p) => p.sha === G2 && p.state === 'failure') && !/retry/.test(r.stdout), { r, posts: get().posts });

// --- the app identity must be real: app id, bot login and bot id name one app (apps/<slug> and users/<bot>, looked up with the app token)
put(world({ apps: { 'dodd-agent': { id: 4242 } }, users: { 'dodd-agent[bot]': { id: 369341635, type: 'Bot' } } }));
r = run(['--repo', REPO], { DODD_COUNCIL_APP_ID: '7777', DODD_COUNCIL_APP_BOT: 'dodd-agent[bot]', DODD_COUNCIL_APP_BOT_ID: '369341635' });
check('another app\'s id configured with the authoring agents\' bot and bot id: refused, nothing posted', r.status === 1 && get().posts.length === 0 && /the app dodd-agent has id 4242, not the configured DODD_COUNCIL_APP_ID 7777/.test(r.stderr), r);
r = run(['--repo', REPO], { DODD_COUNCIL_APP_ID: '4242', DODD_COUNCIL_AUTHOR_APP_ID: '4242', DODD_COUNCIL_APP_BOT: 'dodd-agent[bot]', DODD_COUNCIL_APP_BOT_ID: '369341635' });
check('the authoring app itself: refused (exit 2)', r.status === 2 && get().posts.length === 0, r);
r = run(['--repo', REPO], { DODD_COUNCIL_APP_ID: '7777' });
check('an app id that is not the id of the app named by the bot: refused', r.status === 1 && get().posts.length === 0 && /has id 9001, not the configured DODD_COUNCIL_APP_ID 7777/.test(r.stderr), r);

// --- a 404 on the group's commit listing posts nothing and retries (it is not a verdict)
put(world());
r = run(['--repo', REPO], { STUB_404: 'per_page=100' });
check('a 404 on the group commit listing: nothing posted, retry, exit 1', r.status === 1 && get().posts.length === 0 && /retry/.test(r.stdout), r);

// --- concurrent runs: an existing failure of the app is not flipped back to success
put(world({ statuses: { [sha('1')]: PIN(12), [sha('2')]: PIN(9), [G2]: [{ context: 'dodd/council', state: 'failure', description: 'merge group: not passed: someone else decided', creator: { login: 'council-app[bot]', id: 5001 } }] } }));
r = run(['--repo', REPO]);
check('the app\'s newest status on the group is a failure and the verdict is success: not overwritten', r.status === 0 && get().posts.length === 1 && get().posts[0].sha === G1 && /group fffffff \(#9\): decided/.test(r.stdout), { r, posts: get().posts });
const cur = (state, description, creatorId = '5001') => ({ state, description, creatorId });
check('skipReason: identical verdict, the app\'s own failure over success is decided, its own success over a failure is not (a revoked PASS must win), others\' statuses and a missing one are not', skipReason(cur('success', 'd'), '5001', 'success', 'd') === 'unchanged' && skipReason(cur('failure', 'x'), '5001', 'success', 'y') === 'decided' && skipReason(cur('success', 'x'), '5001', 'failure', 'y') === null && skipReason(cur('failure', 'x', '777'), '5001', 'success', 'y') === null && skipReason(cur('success', 'x', '777'), '5001', 'failure', 'y') === null && skipReason(null, '5001', 'success', 'y') === null);

// --- a group commit that already landed (core #104: merged through the queue, then a failure was posted on the landed commit)
// PR 9's heavy jobs are not attested, so its group is judged a failure; that verdict must never reach a commit that already landed
const bad9 = { canned: jobsOf(9, sha('2'), { 'checks-scripts': 'skipped' }) };
put(world(bad9));
r = run(['--repo', REPO]);
check('baseline: a queued group whose PR is not attested still gets its failure', get().posts.find((p) => p.sha === G2)?.state === 'failure', get().posts);
put(world({ ...bad9, compare: { [`${TIP}...${G2}`]: 'behind' } }));
r = run(['--repo', REPO]);
st = get();
check('a group commit that is already in stage (compare stage...head is behind): no failure posted on it, said landed, exit 0; the other group is judged as usual', r.status === 0 && !st.posts.some((p) => p.sha === G2) && st.posts.some((p) => p.sha === G1 && p.state === 'success') && /group fffffff \(#9\): landed/.test(r.stdout), { r, posts: st.posts });
put(world({ ...bad9, compare: { [`${TIP}...${G2}`]: 'identical' } }));
r = run(['--repo', REPO]);
check('a group commit that is the tip of stage (identical): nothing posted on it', r.status === 0 && !get().posts.some((p) => p.sha === G2) && /group fffffff \(#9\): landed/.test(r.stdout), { r, posts: get().posts });
put(world({ prs: { 12: w12.pr, 9: { ...w9.pr, state: 'closed' } }, compare: { [`${TIP}...${G2}`]: 'behind' } }));
r = run(['--repo', REPO]);
check('a PR merged while its group was judged (closed, so the judge says "not open"): still no failure on the landed group commit', r.status === 0 && !get().posts.some((p) => p.sha === G2), { r, posts: get().posts });
// a group that is merely not listed any more is not proof that it landed: the failure is still posted (the 1st listing, the run's own, shows both groups).
// A run lists the queue once, so the 2nd queueSeq entry here and in the three revocation cases below is never read today: they guard against a
// re-listing before the post (an earlier round of the landed check had one) coming back and taking a missing group for a landed one.
const q = world().queue;
put(world({ ...bad9, queue: undefined, queueSeq: [q, [q[0]]] }));
r = run(['--repo', REPO]);
check('a group the queue no longer lists but that is not in stage: the failure is posted (only a compare behind or identical skips it)', r.status === 0 && get().posts.some((p) => p.sha === G2 && p.state === 'failure'), { r, posts: get().posts });
// a success the app already posted on a still-queued group is replaced by a failure when the council revokes a PR's PASS afterwards: failure must win
const succ9 = [{ context: 'dodd/council', state: 'success', description: 'merge group: council PASS on #9', creator: { login: 'council-app[bot]', id: 5001 } }];
for (const [word, state] of [['FIX', 'failure'], ['HOLD', 'pending']]) {
  put(world({ statuses: { [sha('1')]: PIN(12), [sha('2')]: [{ ...PIN(9)[0], state }], [G2]: succ9 } }));
  r = run(['--repo', REPO]);
  st = get();
  check(`revocation after success (${word} on PR 9's head while its group is queued): the app's success on the group is replaced by a failure naming it`, r.status === 0 && st.posts.some((p) => p.sha === G2 && p.state === 'failure' && new RegExp(`#9 council is ${state}`).test(p.description)) && /group fffffff \(#9\): posted failure/.test(r.stdout), { r, posts: st.posts });
}
put(world({ statuses: { [sha('1')]: PIN(12), [sha('2')]: PIN(9), [G2]: succ9 } }));
r = run(['--repo', REPO]);
check('the same success with the verdict still a success is unchanged (nothing posted on that group)', r.status === 0 && !get().posts.some((p) => p.sha === G2) && /group fffffff \(#9\): unchanged success/.test(r.stdout), { r, posts: get().posts });
put(world({ ...bad9, compare: { [`${TIP}...${G2}`]: 'behind' }, statuses: { [sha('1')]: PIN(12), [sha('2')]: PIN(9), [G2]: succ9 } }));
r = run(['--repo', REPO]);
check('a landed group that holds the app\'s success and is now judged a failure: landed, nothing posted (landedInStage, not skipReason, protects it)', r.status === 0 && !get().posts.some((p) => p.sha === G2) && /group fffffff \(#9\): landed/.test(r.stdout), { r, posts: get().posts });
put(world({ ...bad9, statuses: { [sha('1')]: PIN(12), [sha('2')]: PIN(9), [G2]: [{ context: 'dodd/council', state: 'success', description: 'someone else', creator: { login: 'mallory', id: 777 } }] } }));
r = run(['--repo', REPO]);
check('a success by anyone else than the app does not protect the commit: the app\'s failure is posted', get().posts.find((p) => p.sha === G2)?.state === 'failure', get().posts);
// a revocation after the group's success must not wait for a run because of a lookup hiccup: the failure is posted on run 1 and the run ends 0
const revoked = (extra = {}) => world({ statuses: { [sha('1')]: PIN(12), [sha('2')]: [{ ...PIN(9)[0], state: 'failure' }], [G2]: succ9 }, ...extra });
// the 2nd queueSeq entry of the next three is never read while a run lists the queue once (see above): a guard against the re-listing coming back
const posted1 = (name, res) => check(`revocation after success, ${name}: the failure is posted on the first run, exit 0`, res.status === 0 && get().posts.some((p) => p.sha === G2 && p.state === 'failure') && /group fffffff \(#9\): posted failure/.test(res.stdout), { res, posts: get().posts });
put(revoked({ queue: undefined, queueSeq: [q, []] }));
posted1('a listing that is briefly empty', run(['--repo', REPO]));
put(revoked({ queue: undefined, queueSeq: [q, null] }));
posted1('a listing without a merge queue', run(['--repo', REPO]));
put(revoked({ queue: undefined, queueSeq: [q, 'fail'] }));
posted1('a listing that fails', run(['--repo', REPO]));
put(revoked());
posted1('a compare that fails (500)', run(['--repo', REPO], { STUB_FAIL: `compare/${TIP}...${G2}` }));
put(revoked());
posted1('a compare that is a 404', run(['--repo', REPO], { STUB_404: `compare/${TIP}...${G2}` }));
// a success never needs the landed check: it is posted even when that lookup is down
put(world());
r = run(['--repo', REPO], { STUB_FAIL: `compare/${TIP}...` });
check('a success is posted although the landed check would fail (it is only made for a failure)', r.status === 0 && get().posts.length === 2 && get().posts.every((p) => p.state === 'success'), { r, posts: get().posts });
put(world(bad9));
r = run(['--repo', REPO], { STUB_FAIL: `compare/${TIP}...${G2}` });
check('a failure verdict with a failing compare is posted too (exit 0)', r.status === 0 && get().posts.find((p) => p.sha === G2)?.state === 'failure', { r, posts: get().posts });
put(world({ ...bad9, compare: { [`${TIP}...${G2}`]: 'behind' } }));
r = run(['--repo', REPO, '--dry-run']);
check('--dry-run also says landed and would post nothing', r.status === 0 && /group fffffff \(#9\): landed/.test(r.stdout) && !/would-post failure/.test(r.stdout), r);
put(world());
check('landedInStage (against the tip SHA): ahead = false; behind and identical = true; a failing lookup throws', landedInStage(REPO, G1, env) === false && (put(world({ compare: { [`${TIP}...${G1}`]: 'behind' } })), landedInStage(REPO, G1, env)) === true && (put(world({ compare: { [`${TIP}...${G1}`]: 'identical' } })), landedInStage(REPO, G1, env)) === true && (put(world()), (() => { try { landedInStage(REPO, G1, { ...env, STUB_FAIL: `compare/${TIP}` }); return false; } catch { return true; } })()));

// --- the landed check resolves refs/heads/stage to a SHA first: a tag named stage must not stand in for the branch (the bare
// name is what such a tag could answer: compare stage...<group> says behind while the branch tip's compare says ahead)
const shadow = { [`stage...${G2}`]: 'behind', [`stage...${G1}`]: 'behind' };
const postsFail2 = (name, res) => check(`${name}: the failure is posted on the group commit (not landed), exit 0`, res.status === 0 && get().posts.some((p) => p.sha === G2 && p.state === 'failure') && /group fffffff \(#9\): posted failure/.test(res.stdout), { res, posts: get().posts });
put(world({ ...bad9, compare: shadow }));
postsFail2('a bare stage... compare says behind but the branch tip\'s does not (a tag named stage)', run(['--repo', REPO]));
put(world({ ...bad9, compare: shadow }));
postsFail2('refs/heads/stage cannot be resolved (500)', run(['--repo', REPO], { STUB_FAIL: 'git/ref/heads/stage' }));
put(world({ ...bad9, compare: shadow, refs: {} }));
postsFail2('refs/heads/stage is missing (404)', run(['--repo', REPO]));
for (const [what, v] of [['a tag ref', { ref: 'refs/tags/stage', object: { sha: TIP, type: 'commit' } }], ['a tag object', { ref: 'refs/heads/stage', object: { sha: TIP, type: 'tag' } }], ['no SHA', { ref: 'refs/heads/stage', object: { sha: 'stage', type: 'commit' } }], ['a list', [{ ref: 'refs/heads/stage', object: { sha: TIP, type: 'commit' } }]]]) {
  put(world({ ...bad9, compare: { ...shadow, [`${TIP}...${G2}`]: 'behind' }, refs: { 'heads/stage': v } }));
  postsFail2(`the ref answer is ${what}, even with the tip's compare saying behind`, run(['--repo', REPO]));
}
put(world({ compare: shadow }));
check('landedInStage: a bare stage... compare saying behind is not landed (the tip SHA is compared); a missing branch ref throws', landedInStage(REPO, G1, env) === false && (put(world({ compare: { [`${TIP}...${G1}`]: 'behind' } })), landedInStage(REPO, G1, env)) === true && (put(world({ compare: shadow, refs: {} })), (() => { try { landedInStage(REPO, G1, env); return false; } catch { return true; } })()));

// --- a landed check that throws says why in the run record's row (short, no token), and the failure is still posted
const ws4 = path.join(tmp, 'ws4');
fs.mkdirSync(ws4);
const row4 = () => JSON.parse(fs.readFileSync(path.join(ws4, '.dodd', 'cache', 'council-queue-reporter', 'last-run.json'), 'utf8')).groups.find((g) => g.head === G2);
put(world(bad9));
r = run(['--repo', REPO], { DODD_WORKSPACE_ROOT: ws4, STUB_FAIL: `compare/${TIP}...${G2}` });
check('a compare that fails: the row keeps the posted description and adds the compare error', r.status === 0 && row4()?.outcome === 'posted' && row4()?.state === 'failure' && /^merge group: .*\(landed check failed: gh api repos\/o\/r\/compare\/e{40}\.\.\.f{40}\?per_page=1 failed: HTTP 500: stub failure\)$/.test(row4()?.description) && get().posts.find((p) => p.sha === G2)?.description === row4()?.description.replace(/ \(landed check failed: .*\)$/, ''), { r, row: row4(), posts: get().posts });
put(world({ ...bad9, refs: {} }));
r = run(['--repo', REPO], { DODD_WORKSPACE_ROOT: ws4 });
check('a branch ref that is missing: the row says so', r.status === 0 && row4()?.outcome === 'posted' && /\(landed check failed: gh api repos\/o\/r\/git\/ref\/heads\/stage failed: HTTP 404: Not Found\)$/.test(row4()?.description), { r, row: row4() });
put(world({ ...bad9, refs: { 'heads/stage': { ref: 'refs/tags/stage', object: { sha: TIP, type: 'commit' } } } }));
r = run(['--repo', REPO], { DODD_WORKSPACE_ROOT: ws4 });
check('a branch ref that is not the branch: the row says so', r.status === 0 && /\(landed check failed: refs\/heads\/stage did not resolve to a commit\)$/.test(row4()?.description), { r, row: row4() });
put(world({ ...bad9, canned: { ...bad9.canned, [`repos/${REPO}/git/ref/heads/stage`]: { fail: `HTTP 500: token ${TOKEN} rejected ${'x'.repeat(400)}\nsecond line` } } }));
r = run(['--repo', REPO], { DODD_WORKSPACE_ROOT: ws4 });
check('the error in the row is one short line with no token in it (and the run\'s output carries none either)', r.status === 0 && /landed check failed: /.test(row4()?.description) && !row4()?.description.includes(TOKEN) && !/ghs_/.test(row4()?.description) && !/second line/.test(row4()?.description) && row4()?.description.length <= 400 && !r.stdout.includes(TOKEN) && !r.stderr.includes(TOKEN), { r, row: row4() });

// --- shortError: tokens go whatever the words around them are, and a parse error stays readable
{
  check('shortError: a bare token is masked by its shape alone', shortError(`remote said ${TOKEN}, retry`) === 'remote said <redacted>, retry', shortError(`remote said ${TOKEN}, retry`));
  const shown = shownSecrets(shortError);
  check('shortError: no value is left in any of the shared spellings', shown.length === 0, shown);
  const bad = unmasked(shortError, LOOSE_TOKENS);
  check('shortError: no piece of an app token is left, in any place or at any cut', bad.length === 0, bad[0]);
  check('shortError: nor when the 200-character cap falls inside it', Array.from({ length: 100 }, (_, i) => 110 + i).every((at) => leftOf(APP_TOKEN, shortError(`${'x'.repeat(at)} ${APP_TOKEN}`)).length === 0));
  const parse = (text) => { try { JSON.parse(text); } catch (e) { return e; } return null; };
  const errors = ['<!DOCTYPE html>', 'undefined', "{'a': 1}", '{"a": 1,}', '{"a": tru}', '', '{', '"""'].map((t) => parse(t));
  check('shortError: a JSON parse error keeps its first line', errors.every((e) => shortError(e) === e.message.split('\n')[0]), errors.map((e) => [e.message, shortError(e)]));
  check('shortError: so do the older forms of it', ['Unexpected token < in JSON at position 0', 'invalid character: Unexpected token }'].every((t) => shortError(t) === t));
  for (const [text, want] of [
    ['bad token abc123 given', 'bad token <redacted> given'], ['Token: x, token  a', 'Token: <redacted>, token <redacted>'], ['Authorization: Bearer abc.def', 'Authorization: <redacted>'],
    ['Unexpected token abc123 given', 'Unexpected token <redacted> given'], [`Unexpected token 'B', "Bad token abc123" is not valid JSON`, `Unexpected token 'B', "Bad token <redacted> is not valid JSON`],
  ]) check(`shortError: ${text}`, shortError(text) === want, shortError(text));
  const r2 = scaling(shortError, (n) => 'eyJ-'.repeat(n / 4), 1 << 12);
  check(`shortError: cost of a long run of token characters scales linearly (${r2.text})`, r2.linear);
}

// --- the wrong token: posts by another creator stop the run, once, and are not retried until the configuration changes
const ws2 = path.join(tmp, 'ws2');
fs.mkdirSync(ws2);
put(world());
r = run(['--repo', REPO], { DODD_WORKSPACE_ROOT: ws2, STUB_CREATOR: 'other-app[bot]', STUB_CREATOR_ID: '777' });
const recOf2 = () => JSON.parse(fs.readFileSync(path.join(ws2, '.dodd', 'cache', 'council-queue-reporter', 'last-run.json'), 'utf8'));
let rec2 = JSON.parse(fs.readFileSync(path.join(ws2, '.dodd', 'cache', 'council-queue-reporter', 'last-run.json'), 'utf8'));
check('a status created by another account than the configured bot: exit 1, the message says so, the run stopped after one post', r.status === 1 && get().posts.length === 1 && /not the configured council app bot 5001/.test(r.stderr) && rec2.fatal?.code === 'wrong-token' && !JSON.stringify(rec2).includes(TOKEN), { r, rec2 });
r = run(['--repo', REPO], { DODD_WORKSPACE_ROOT: ws2 });
check('the next run refuses to post at all (no loop of wrong statuses), exit 1', r.status === 1 && get().posts.length === 1 && /not posting/.test(r.stderr), { r, posts: get().posts.length });
r = run(['--repo', REPO, '--dry-run'], { DODD_WORKSPACE_ROOT: ws2 });
check('--dry-run ignores the marker (says so), posts nothing and does not touch the record', r.status === 0 && /ignores it/.test(r.stderr) && recOf2().fatal?.code === 'wrong-token', { r, rec: recOf2() });
r = run(['--repo', REPO], { DODD_WORKSPACE_ROOT: ws2, DODD_COUNCIL_APP_TOKEN_CMD: JSON.stringify([process.execPath, tokenScript, 'second']) });
check('a changed app configuration clears the marker: it posts again', r.status === 0 && get().posts.length >= 2, { r, posts: get().posts.length });
check('configKey changes with the app id, bot id and token command and is not the token', configKey(councilConfig(base)) !== configKey(councilConfig({ ...base, DODD_COUNCIL_APP_ID: '9002' })) && configKey(councilConfig(base)) !== configKey(councilConfig({ ...base, DODD_COUNCIL_APP_BOT_ID: '5009' })) && !configKey(councilConfig(base)).includes(TOKEN));

// --- the run record is written for failed runs too
const ws3 = path.join(tmp, 'ws3');
fs.mkdirSync(ws3);
const recOf = (w) => JSON.parse(fs.readFileSync(path.join(w, '.dodd', 'cache', 'council-queue-reporter', 'last-run.json'), 'utf8'));
put(world());
r = run(['--repo', REPO], { DODD_WORKSPACE_ROOT: ws3, DODD_COUNCIL_APP_TOKEN_CMD: JSON.stringify([process.execPath, badTokenScript]) });
check('a token command failure is recorded (failed, with the error, no token) and exits 1', r.status === 1 && recOf(ws3).failed === true && /token command failed/.test(recOf(ws3).error) && get().posts.length === 0, { r, rec: recOf(ws3) });
r = run(['--repo', REPO], { DODD_WORKSPACE_ROOT: ws3, STUB_FAIL: 'graphql' });
check('a queue listing failure is recorded too', r.status === 1 && recOf(ws3).failed === true && /cannot list the merge queue/.test(recOf(ws3).error), { r, rec: recOf(ws3) });
r = run(['--repo', REPO], { DODD_WORKSPACE_ROOT: ws3, DODD_COUNCIL_APP_ID: '' });
check('a missing configuration is recorded too (exit 2)', r.status === 2 && recOf(ws3).failed === true && /no council app is configured/.test(recOf(ws3).error), { r, rec: recOf(ws3) });

// --- the job definition: a token-free node job in the updates module, shipped disabled
const cfg = fs.readFileSync(path.join(HERE, '..', '..', 'modules', 'updates', 'jobs', 'council-queue-reporter', 'config.yaml'), 'utf8');
const manifest = fs.readFileSync(path.join(HERE, '..', '..', 'modules', 'updates', 'dodd.module.yaml'), 'utf8');
check('job: a node job (model none, no Claude tokens) that runs this script from the core root', /^runner: node$/m.test(cfg) && /^model: none$/m.test(cfg) && /ops\/scripts\/council-queue-reporter\.mjs/.test(cfg) && /^  base: code$/m.test(cfg), cfg);
check('job: ships disabled and is scheduled every minute (a queue check waits for it)', /^enabled: false$/m.test(cfg) && /^cron: "\*\/1 \* \* \* \*"/m.test(cfg) && /^managedBy: jobs$/m.test(cfg), cfg);
const COUNCIL_KEYS = ['councilRepo', 'councilAppId', 'councilAppBotId', 'councilAppBot', 'councilAppTokenCommand', 'councilAuthorAppId', 'councilSmallChanges'];
check('the job definition names every setting (repository, app id, bot id and login, token command, authoring app id, small changes), with no default app', COUNCIL_KEYS.every((k) => cfg.includes(k)) && !/6228417|dodd-agent/.test(cfg + manifest), cfg);
check('...and the settings every install sees do not name them: the job is for maintainers', /^audience: maintainer\b/m.test(cfg) && !/^\s+council\w+:/m.test(manifest), manifest);

console.log(`council-queue-reporter selftest: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
