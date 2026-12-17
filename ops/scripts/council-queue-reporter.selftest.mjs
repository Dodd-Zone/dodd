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
import { queueGroups, reportOnce, statusFor } from './council-queue-reporter.mjs';
import { appEnv } from './lib/council.mjs';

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
const stateFile = path.join(tmp, 'state.json');
const TOKEN = 'ghs_selftesttoken0123456789';
const tokenScript = path.join(tmp, 'token.mjs');
fs.writeFileSync(tokenScript, `process.stdout.write('${TOKEN}\\n');`);
const base = { ...process.env, DODD_GH_BIN: path.join(HERE, 'fixtures', 'council-gh-stub.mjs'), STUB_STATE: stateFile, STUB_TOKEN: TOKEN, DODD_COUNCIL_APP_BOT: 'council-app[bot]', DODD_COUNCIL_APP_TOKEN_CMD: JSON.stringify([process.execPath, tokenScript]) };
for (const k of ['GH_TOKEN', 'GITHUB_TOKEN', 'DODD_GH_ACCOUNTS', 'STUB_FAIL', 'DODD_MODULE_CONFIG', 'DODD_COUNCIL_REPO', 'STUB_CREATOR', 'STUB_CREATOR_ID']) delete base[k];
const put = (st) => fs.writeFileSync(stateFile, JSON.stringify({ posts: [], statuses: {}, subjects: [], prs: {}, ...st }));
const get = () => JSON.parse(fs.readFileSync(stateFile, 'utf8'));
const run = (args, env = {}) => spawnSync(process.execPath, [path.join(HERE, 'council-queue-reporter.mjs'), ...args], { encoding: 'utf8', env: { ...base, ...env } });
const REPO = 'o/r';

// A queue of two groups on stage: group 1 = PR 12 on the stage tip GB; group 2 = PR 9 stacked on group 1.
const GB = sha('c');
const G1 = sha('d');
const G2 = sha('f');
const PIN = (n, at = GB) => [{ context: 'dodd/council', state: 'success', description: `PASS T1 pr=${n} base=stage@${at}`, creator: { login: 'council-app[bot]', id: 5001 } }];
const world = (extra = {}) => ({
  commits: [
    { sha: sha('1'), parents: [GB], subject: 'PR 12: a change' },
    { sha: G1, parents: [GB, sha('1')], subject: 'Merge pull request #12 from o/x' },
    { sha: sha('2'), parents: [GB], subject: 'PR 9: a change' },
    { sha: G2, parents: [G1, sha('2')], subject: 'Merge pull request #9 from o/y' },
  ].map((c) => ({ sha: c.sha, parents: c.parents, subject: c.subject })),
  prs: { 12: { state: 'open', head: sha('1') }, 9: { state: 'open', head: sha('2') } },
  statuses: { [sha('1')]: PIN(12), [sha('2')]: PIN(9) },
  queue: [
    { state: 'AWAITING_CHECKS', baseCommit: { oid: GB }, headCommit: { oid: G1, committedDate: new Date(Date.now() - 12_000).toISOString() }, pullRequest: { number: 12 } },
    { state: 'QUEUED', baseCommit: { oid: G1 }, headCommit: { oid: G2, committedDate: new Date(Date.now() - 7_000).toISOString() }, pullRequest: { number: 9 } },
  ],
  ...extra,
});

// --- the listing
put(world());
const env = appEnv(base);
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

// --- a failure: PR 9 was pushed after its PASS
put(world({ prs: { 12: { state: 'open', head: sha('1') }, 9: { state: 'open', head: sha('7') } } }));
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
r = run([]);
check('no repository: exit 2', r.status === 2 && /no repository/.test(r.stderr), r);
r = run([], { DODD_MODULE_CONFIG: JSON.stringify({ councilRepo: REPO, councilAppBot: 'council-app[bot]', councilAppTokenCommand: [process.execPath, tokenScript] }), DODD_COUNCIL_APP_BOT: '', DODD_COUNCIL_APP_TOKEN_CMD: '' });
check('the scheduler passes the repository, the bot and the token command in the module config', r.status === 0 && get().posts.length === 2, { r, posts: get().posts.length });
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

// --- the job definition: a token-free node job in the updates module, shipped disabled
const cfg = fs.readFileSync(path.join(HERE, '..', '..', 'modules', 'updates', 'jobs', 'council-queue-reporter', 'config.yaml'), 'utf8');
const manifest = fs.readFileSync(path.join(HERE, '..', '..', 'modules', 'updates', 'dodd.module.yaml'), 'utf8');
check('job: a node job (model none, no Claude tokens) that runs this script from the core root', /^runner: node$/m.test(cfg) && /^model: none$/m.test(cfg) && /ops\/scripts\/council-queue-reporter\.mjs/.test(cfg) && /^  base: code$/m.test(cfg), cfg);
check('job: ships disabled and is scheduled every minute (a queue check waits for it)', /^enabled: false$/m.test(cfg) && /^cron: "\*\/1 \* \* \* \*"/m.test(cfg) && /^managedBy: jobs$/m.test(cfg), cfg);
check('the module config declares the repository, the app bot and the token command', ['councilRepo', 'councilAppBot', 'councilAppTokenCommand'].every((k) => manifest.includes(k)), manifest);

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`council-queue-reporter selftest: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
