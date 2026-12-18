#!/usr/bin/env node
// Self-test for council-status.mjs and lib/council.mjs: the `dodd/council` commit
// status (PASS/FIX/HOLD), its description, and the refusal of a stale sha or a closed PR.
//
//   node ops/scripts/council-status.selftest.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { BOT_POSTER, appEnv, appToken, baseCovered, bindingSuffix, councilConfig, councilStatusOf, normalizeState, parseBinding, requireCouncilApp, SHA_RE, trustedCouncilPass, trustedPosters, verifyBot } from './lib/council.mjs';
import { parseArgs } from './council-status.mjs';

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

const H = (c) => c.repeat(40);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'council-status-selftest-'));
const stateFile = path.join(tmp, 'state.json');
// gh is a stub script over a JSON state file (fixtures/council-gh-stub.mjs), so nothing reaches GitHub.
// The council app: a fake token command prints a fake installation token; the stub refuses a POST without it.
const TOKEN = 'ghs_selftesttoken0123456789';
const tokenScript = path.join(tmp, 'token.mjs');
fs.writeFileSync(tokenScript, `process.stdout.write('${TOKEN}\\n');`);
const base = { ...process.env, DODD_GH_BIN: path.join(HERE, 'fixtures', 'council-gh-stub.mjs'), STUB_STATE: stateFile, STUB_TOKEN: TOKEN, DODD_COUNCIL_APP_ID: '9001', DODD_COUNCIL_APP_BOT_ID: '5001', DODD_COUNCIL_APP_BOT: 'council-app[bot]', DODD_COUNCIL_APP_TOKEN_CMD: JSON.stringify([process.execPath, tokenScript]) };
for (const k of ['GH_TOKEN', 'GITHUB_TOKEN', 'DODD_GH_ACCOUNTS', 'STUB_FAIL', 'DODD_MODULE_CONFIG', 'DODD_COUNCIL_REPO', 'DODD_COUNCIL_AUTHOR_APP_ID']) delete base[k];
const put = (st) => fs.writeFileSync(stateFile, JSON.stringify({ posts: [], statuses: {}, subjects: [], prs: {}, ...st }));
const get = () => JSON.parse(fs.readFileSync(stateFile, 'utf8'));
const run = (script, args, env = {}) => spawnSync(process.execPath, [path.join(HERE, script), ...args], { encoding: 'utf8', env: { ...base, ...env } });
const REPO = 'o/r';
const status = (extra) => ['--repo', REPO, '--pr', '7', '--sha', H('a'), '--state', 'PASS', ...extra];

// --- arguments
check('PASS/FIX/HOLD map to success/failure/pending', normalizeState('PASS') === 'success' && normalizeState('fix') === 'failure' && normalizeState('Hold') === 'pending' && normalizeState('MAYBE') === null);
check('a short sha is not a sha', !SHA_RE.test('abc1234') && SHA_RE.test(H('b')));
for (const [name, args] of [
  ['no sha', ['--repo', REPO, '--pr', '7', '--state', 'PASS']],
  ['short sha', ['--repo', REPO, '--pr', '7', '--sha', 'abc1234', '--state', 'PASS']],
  ['bad state', ['--repo', REPO, '--pr', '7', '--sha', H('a'), '--state', 'MAYBE']],
  ['bad tier', status(['--tier', 'T9'])],
  ['bad repo', ['--repo', 'nope', '--pr', '7', '--sha', H('a'), '--state', 'PASS']],
  ['unknown flag', status(['--force', 'yes'])],
  ['--integration-branch (stage only)', status(['--integration-branch', 'main'])],
]) {
  let err = null;
  try { parseArgs(args); } catch (e) { err = e.message; }
  check(`parseArgs refuses: ${name}`, !!err, err);
}
check('exit 2 on a usage error', run('council-status.mjs', ['--repo', REPO]).status === 2);

// --- council-status.mjs
put({ prs: { 7: { state: 'open', head: H('a') } } });
let r = run('council-status.mjs', status(['--tier', 'T1', '--scores', '9/9/8', '--round', '2']));
let st = get();
check('PASS on the current head: exit 0, one POST', r.status === 0 && st.posts.length === 1, r);
check('the POST is dodd/council = success on the head', st.posts[0]?.sha === H('a') && st.posts[0]?.context === 'dodd/council' && st.posts[0]?.state === 'success' && st.posts[0]?.method === 'POST', st.posts);
const BIND = ` pr=7 base=stage@${'b'.repeat(40)}`;
check('the description carries verdict, tier, scores, round and the binding to PR, branch and base commit', st.posts[0]?.description === `PASS T1 scores 9/9/8 round 2${BIND}`, st.posts[0]);
check('it prints the resulting combined status', r.stdout.includes(`dodd/council: success (PASS T1 scores 9/9/8 round 2${BIND})`), r.stdout);

// --- posted as the council app: the token comes from the configured command and only reaches gh's environment
check('the POST carries the app installation token (the stub refuses any other), and the token is never printed', st.posts[0]?.token === true && !r.stdout.includes(TOKEN) && !r.stderr.includes(TOKEN), { posts: st.posts });
put({ prs: { 7: { state: 'open', head: H('a') } } });
r = run('council-status.mjs', status([]), { DODD_COUNCIL_APP_TOKEN_CMD: '' });
check('no token command: refused, nothing posted (a user token is never used)', r.status === 1 && get().posts.length === 0 && /council app is not usable.*no council app token command/.test(r.stderr), { r, posts: get().posts });
r = run('council-status.mjs', status([]), { DODD_COUNCIL_APP_BOT: '' });
check('no app bot login configured: refused, nothing posted', r.status === 1 && get().posts.length === 0 && /must be the bot account/.test(r.stderr), r);
r = run('council-status.mjs', status([]), { DODD_COUNCIL_APP_ID: '' });
check('no app id configured (and no default): refused, nothing posted', r.status === 1 && get().posts.length === 0 && /no council app is configured \(DODD_COUNCIL_APP_ID/.test(r.stderr), r);
r = run('council-status.mjs', status([]), { DODD_COUNCIL_APP_BOT_ID: '' });
check('no bot user id configured: refused, nothing posted', r.status === 1 && get().posts.length === 0 && /DODD_COUNCIL_APP_BOT_ID/.test(r.stderr), r);
r = run('council-status.mjs', status([]), { DODD_COUNCIL_AUTHOR_APP_ID: '9001' });
check('the council app is the authoring app: refused, nothing posted', r.status === 1 && get().posts.length === 0 && /authoring agents' app/.test(r.stderr), r);
r = run('council-status.mjs', status([]), { DODD_COUNCIL_AUTHOR_APP_ID: '9002' });
check('a different authoring app id does not block posting', r.status === 0 && get().posts.length === 1, r);
put({ prs: { 7: { state: 'open', head: H('a') } }, ...{ apps: { 'dodd-agent': { id: 4242 } }, users: { 'dodd-agent[bot]': { id: 369341635, type: 'Bot' } } } });
r = run('council-status.mjs', status([]), { DODD_COUNCIL_APP_ID: '7777', DODD_COUNCIL_APP_BOT: 'dodd-agent[bot]', DODD_COUNCIL_APP_BOT_ID: '369341635' });
check('another app\'s id with the authoring agents\' bot and bot id (the app named by the bot has another id): refused, nothing posted', r.status === 1 && get().posts.length === 0 && /the app dodd-agent has id 4242, not the configured DODD_COUNCIL_APP_ID 7777/.test(r.stderr), r);
r = run('council-status.mjs', status([]), { DODD_COUNCIL_APP_ID: '4242', DODD_COUNCIL_AUTHOR_APP_ID: '4242', DODD_COUNCIL_APP_BOT: 'dodd-agent[bot]', DODD_COUNCIL_APP_BOT_ID: '369341635' });
check('the authoring app itself (its id configured as both): refused', r.status === 1 && get().posts.length === 0 && /authoring agents' app/.test(r.stderr), r);
put({ prs: { 7: { state: 'open', head: H('a') } } });
r = run('council-status.mjs', status([]), { DODD_COUNCIL_APP_BOT: 'ghost-app[bot]' });
check('a bot login that is no GitHub App: refused, nothing posted', r.status === 1 && get().posts.length === 0 && /ghost-app/.test(r.stderr), r);
put({ prs: { 7: { state: 'open', head: H('a') } } });
r = run('council-status.mjs', status([]), { DODD_COUNCIL_APP_BOT_ID: '4242' });
check('the configured bot id differs from the bot\'s real id (checked with the app token): refused, nothing posted', r.status === 1 && get().posts.length === 0 && /not the configured DODD_COUNCIL_APP_BOT_ID 4242/.test(r.stderr), r);
r = run('council-status.mjs', status([]), { DODD_COUNCIL_APP_BOT: 'someone-else' });
check('a bot name that is not "<slug>[bot]" is refused', r.status === 1 && get().posts.length === 0 && /must be the bot account/.test(r.stderr), r);
r = run('council-status.mjs', status([]), { DODD_COUNCIL_APP_TOKEN_CMD: JSON.stringify([process.execPath, '-e', 'process.exit(3)']) });
check('a failing token command: refused, nothing posted, the message names no token', r.status === 1 && get().posts.length === 0 && /token command failed/.test(r.stderr), r);
r = run('council-status.mjs', status([]), { DODD_COUNCIL_APP_TOKEN_CMD: JSON.stringify([process.execPath, '-e', "process.stdout.write('not a token!')"]) });
check('a token command that prints something else: refused', r.status === 1 && get().posts.length === 0 && /not a token/.test(r.stderr), r);
r = run('council-status.mjs', status([]), { STUB_TOKEN: 'ghs_anotherfaketoken987654321' });
check('a POST the API refuses (the app lacks statuses: write) is a failure, nothing recorded', r.status === 1 && get().posts.length === 0 && /403|failed/.test(r.stderr), r);
r = run('council-status.mjs', status([]), { STUB_CREATOR: 'mallory', STUB_CREATOR_ID: '777' });
check('the status read back is not the app\'s: exit 3, said so', r.status === 3 && /not the council app's/.test(r.stderr), r);
put({ users: { 'council-app[bot]': { id: 5001, type: 'User' } }, prs: { 7: { state: 'open', head: H('a') } } });
r = run('council-status.mjs', status([]));
check('an app bot name that resolves to a non-bot account is refused', r.status === 1 && get().posts.length === 0 && /not a bot account/.test(r.stderr), r);
put({ prs: { 7: { state: 'open', head: H('a') } } });

// --- a PASS only for a PR that targets the integration branch (a stacked PR gets it after retargeting)
put({ prs: { 7: { state: 'open', head: H('a'), base: 'feat/lower-layer' } } });
r = run('council-status.mjs', status([]));
check('PASS on a stacked PR (base is not stage) is refused, nothing posted', r.status === 1 && get().posts.length === 0 && /targets feat\/lower-layer, not stage/.test(r.stderr), { r, posts: get().posts });
r = run('council-status.mjs', ['--repo', REPO, '--pr', '7', '--sha', H('a'), '--state', 'FIX']);
check('a FIX on a stacked PR is allowed (it blocks, never approves)', r.status === 0 && get().posts[0]?.state === 'failure', { r, posts: get().posts });
put({ prs: { 7: { state: 'open', head: H('a'), base: 'main' } } });
r = run('council-status.mjs', status([]));
check('PASS on a PR into main is refused too', r.status === 1 && get().posts.length === 0, r);
put({ prs: { 7: { state: 'open', head: H('a') } } });

put({ prs: { 7: { state: 'open', head: H('b') } } });
r = run('council-status.mjs', status([]));
check('a --sha that is not the PR head is refused: exit 1, nothing posted', r.status === 1 && get().posts.length === 0 && /not the current head/.test(r.stderr), { r, posts: get().posts });
put({ prs: { 7: { state: 'closed', head: H('a') } } });
r = run('council-status.mjs', status([]));
check('a closed PR is refused', r.status === 1 && get().posts.length === 0 && /not open/.test(r.stderr), r.stderr);
put({ prs: { 7: { state: 'open', head: H('a') } } });
for (const [word, state] of [['FIX', 'failure'], ['HOLD', 'pending']]) {
  put({ prs: { 7: { state: 'open', head: H('a') } } });
  r = run('council-status.mjs', ['--repo', REPO, '--pr', '7', '--sha', H('a'), '--state', word]);
  check(`${word} posts ${state}`, r.status === 0 && get().posts[0]?.state === state && get().posts[0]?.description === `${word}${BIND}`, get().posts);
}
put({ prs: { 7: { state: 'open', head: H('a') } } });
r = run('council-status.mjs', status(['--tier', 'T1', '--scores', 'x'.repeat(300)]));
check('a long description is cut to 140 characters and still ends with the binding', get().posts[0]?.description.length === 140 && get().posts[0].description.endsWith(BIND) && parseBinding(get().posts[0].description)?.pr === 7, get().posts[0]?.description);
put({ prs: { 7: { state: 'open', head: H('a') } } });
r = run('council-status.mjs', status([]), { STUB_FAIL: 'statuses' });
check('a failed POST is a failure, not a pass', r.status === 1 && /failed/.test(r.stderr) && !/reading the combined status back/.test(r.stderr), r);
put({ prs: { 7: { state: 'open', head: H('a') } } });
r = run('council-status.mjs', status([]), { STUB_FAIL: `${H('a')}/status` });
check('a PR whose base commit cannot be read is refused', (put({ prs: { 7: { state: 'open', head: H('a'), baseSha: 'short' } } }), run('council-status.mjs', status([])).status === 1 && get().posts.length === 0));
put({ prs: { 7: { state: 'open', head: H('a') } } });
r = run('council-status.mjs', status([]), { STUB_FAIL: `${H('a')}/status` });
check('a failed readback is reported as such: exit 3, the status was posted', r.status === 3 && get().posts.length === 1 && /posted success on aaaaaaa.*reading the combined status back failed/.test(r.stderr), { r, posts: get().posts });

// --- the binding: the description names PR, branch and base commit
check('parseBinding: pr, branch and base sha at the end of a description', JSON.stringify(parseBinding(`PASS T1${bindingSuffix(65, 'stage', 'c'.repeat(40))}`)) === JSON.stringify({ pr: 65, branch: 'stage', baseSha: 'c'.repeat(40) }));
check('parseBinding: none without it, with a short sha, or not at the end', parseBinding('PASS T1') === null && parseBinding('PASS pr=7 base=stage@abc1234') === null && parseBinding(`pr=7 base=stage@${'c'.repeat(40)} PASS`) === null);

// --- reading the status back with its creator (id and login), and who may be trusted (lib/council.mjs)
const D7 = `PASS T1${bindingSuffix(7, 'stage', 'b'.repeat(40))}`;
const S = (state, login, id, description = D7) => ({ context: 'dodd/council', state, description, creator: login === undefined ? null : { login, id } });
put({ statuses: { [H('1')]: [S('success', 'Coordinator', 1001), S('failure', 'coordinator', 1001)], [H('2')]: [{ context: 'ci-summary', state: 'success', creator: { login: 'x', id: 5 } }] } });
const env = { ...base };
const cs = councilStatusOf(REPO, H('1'), env);
check('councilStatusOf: the newest council status, its creator login and id', cs?.state === 'success' && cs.creator === 'Coordinator' && cs.creatorId === '1001', cs);
check('councilStatusOf: another context only is none', councilStatusOf(REPO, H('2'), env) === null && councilStatusOf(REPO, H('3'), env) === null);
check('councilConfig: the environment first, then the module config; a bad token command is none', (() => {
  const mod = JSON.stringify({ councilAppBot: 'mod-app[bot]', councilAppId: 11, councilAppBotId: '22', councilAuthorAppId: '33', councilAppTokenCommand: ['node', 'x.mjs'], councilRepo: 'o/mod' });
  const c1 = councilConfig({ DODD_MODULE_CONFIG: mod });
  const c2 = councilConfig({ DODD_MODULE_CONFIG: mod, DODD_COUNCIL_APP_BOT: 'env-app[bot]', DODD_COUNCIL_APP_ID: '44', DODD_COUNCIL_APP_BOT_ID: 'abc', DODD_COUNCIL_REPO: 'o/env', DODD_COUNCIL_APP_TOKEN_CMD: '["node","y.mjs"]' });
  const c3 = councilConfig({ DODD_COUNCIL_APP_TOKEN_CMD: 'node y.mjs', DODD_MODULE_CONFIG: '{' });
  return c1.appId === '11' && c1.botId === '22' && c1.authorAppId === '33' && c1.bot === 'mod-app[bot]' && c1.tokenCmd.join() === 'node,x.mjs' && c1.repo === 'o/mod' && c2.bot === 'env-app[bot]' && c2.appId === '44' && c2.botId === null && c2.tokenCmd.join() === 'node,y.mjs' && c2.repo === 'o/env' && c3.tokenCmd === null && c3.bot === null;
})());
check('appToken / appEnv: the token reaches only the returned environment', appToken(councilConfig(env)) === TOKEN && appEnv(env).GH_TOKEN === TOKEN && env.GH_TOKEN === undefined);
put({});
check('trustedPosters: exactly the configured bot user id; unset trusts nobody; there is no default app', [...trustedPosters(env)].join() === '5001' && trustedPosters({}).size === 0 && councilConfig({}).appId === null && councilConfig({}).botId === null);
check('requireCouncilApp: all four settings are needed and the authoring app is refused', (() => {
  const ok = councilConfig(env);
  const fails = (c, re) => { try { requireCouncilApp(c); return false; } catch (e) { return re.test(e.message); } };
  return requireCouncilApp(ok) === ok && fails({ ...ok, appId: null }, /APP_ID/) && fails({ ...ok, botId: null }, /BOT_ID/) && fails({ ...ok, bot: 'x' }, /bot account/) && fails({ ...ok, tokenCmd: null }, /token command/) && fails({ ...ok, authorAppId: ok.appId }, /authoring/);
})());
check('verifyBot: looked up with the app token, which must resolve to the configured id; a user account or another id is refused', (() => {
  const cfg = councilConfig(env);
  const ae = appEnv(env, cfg);
  verifyBot(cfg, ae);
  const badApp = (id) => { try { verifyBot({ ...cfg, appId: id }, ae); return false; } catch (e) { return /not the configured DODD_COUNCIL_APP_ID/.test(e.message); } };
  const bad = (id) => { try { verifyBot({ ...cfg, botId: id }, ae); return false; } catch (e) { return /not the configured/.test(e.message); } };
  put({ users: { 'council-app[bot]': { id: 5001, type: 'User' } } });
  let notBot = false;
  try { verifyBot(cfg, ae); } catch (e) { notBot = /not a bot account/.test(e.message); }
  put({});
  return bad('777') && badApp('7777') && notBot;
})());
const T = (state, creator, creatorId, description = D7) => ({ state, description, creator, creatorId }); // what councilStatusOf returns
const posters = new Set(['1001']);
check('trusted: success from an allowlisted id (its login may change) bound to this PR into stage', trustedCouncilPass(cs, posters, 7).ok && trustedCouncilPass(T('success', 'renamed-login', '1001'), posters, 7).ok);
check('not trusted: an empty allowlist fails closed', !trustedCouncilPass(cs, new Set(), 7).ok && /no council app bot is configured/.test(trustedCouncilPass(cs, new Set(), 7).reason));
check('not trusted: an id outside the allowlist, even with a listed login-like name', /who is not the council app \(1001\)/.test(trustedCouncilPass(T('success', 'coordinator', '2002'), posters, 7).reason));
check(`not trusted: ${BOT_POSTER}, even when its id is listed`, !trustedCouncilPass(T('success', BOT_POSTER, '41898282'), new Set(['41898282']), 7).ok && /github-actions\[bot\]/.test(trustedCouncilPass(T('success', BOT_POSTER, '41898282'), new Set(['41898282']), 7).reason));
check('not trusted: no creator, no status, failure, pending', !trustedCouncilPass(T('success', undefined, null), posters, 7).ok && !trustedCouncilPass(null, posters, 7).ok && !trustedCouncilPass(T('failure', 'c', '1001'), posters, 7).ok && !trustedCouncilPass(T('pending', 'c', '1001'), posters, 7).ok);
check('not trusted: a PASS bound to another PR (a status copied from PR 8 to PR 7)', /given to PR #8, not #7/.test(trustedCouncilPass(T('success', 'c', '1001', `PASS${bindingSuffix(8, 'stage', 'b'.repeat(40))}`), posters, 7).reason));
check('not trusted: a PASS given against another branch (a stacked PR reviewed against its lower layer)', /against feat\/lower, not stage/.test(trustedCouncilPass(T('success', 'c', '1001', `PASS${bindingSuffix(7, 'feat/lower', 'b'.repeat(40))}`), posters, 7).reason));
check('not trusted: a PASS with no binding', /not bound to a PR and base/.test(trustedCouncilPass(T('success', 'c', '1001', 'PASS T1 scores 9/9/9'), posters, 7).reason));
put({ compare: { [`${H('1')}...${H('2')}`]: 'behind', [`${H('3')}...${H('2')}`]: 'diverged', [`${H('4')}...${H('2')}`]: 'identical' } });
check('baseCovered: the base is an ancestor of the tip (ahead) or the tip itself (identical), not behind or diverged', baseCovered(REPO, H('5'), H('2'), env) && baseCovered(REPO, H('4'), H('2'), env) && !baseCovered(REPO, H('1'), H('2'), env) && !baseCovered(REPO, H('3'), H('2'), env));
put({ prs: { 7: { state: 'open', head: H('a') } } });

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`council-status selftest: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
