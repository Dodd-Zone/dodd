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
import { BOT_POSTER, appEnv, appToken, baseCovered, bindingSuffix, councilConfig, councilStatusOf, normalizeState, parseBinding, requireCouncilApp, SHA_RE, smallChangeText, trustedCouncilPass, trustedPosters, verifyBot } from './lib/council.mjs';
import { parseArgs } from './council-status.mjs';
import { lintHeadWorkflow, loadYaml } from './lib/ci-attest.mjs';
import { SCANNER, resultFile, textDigest } from './lib/council-scan.mjs';
import { runsFromHead, scoreCount } from './lib/council-pass.mjs';
import { BASE as BASE_SHA, CI_TEXT, MAP_TEXT, b64, packBody, world as prWorld } from './fixtures/council-pr-world.mjs';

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
process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true })); // a failure, a throw or process.exit leaves nothing behind
const stateFile = path.join(tmp, 'state.json');
// gh is a stub script over a JSON state file (fixtures/council-gh-stub.mjs), so nothing reaches GitHub.
// The council app: a fake token command prints a fake installation token; the stub refuses a POST without it.
const TOKEN = 'ghs_selftesttoken0123456789';
const tokenScript = path.join(tmp, 'token.mjs');
fs.writeFileSync(tokenScript, `process.stdout.write('${TOKEN}\\n');`);
const base = { ...process.env, DODD_GH_BIN: path.join(HERE, 'fixtures', 'council-gh-stub.mjs'), STUB_STATE: stateFile, STUB_EXPECTS: TOKEN, DODD_COUNCIL_APP_ID: '9001', DODD_COUNCIL_APP_BOT_ID: '5001', DODD_COUNCIL_APP_BOT: 'council-app[bot]', DODD_COUNCIL_APP_TOKEN_CMD: JSON.stringify([process.execPath, tokenScript]) };
for (const k of ['GH_TOKEN', 'GITHUB_TOKEN', 'DODD_GH_ACCOUNTS', 'STUB_FAIL', 'STUB_GIT_URL', 'DODD_MODULE_CONFIG', 'DODD_COUNCIL_REPO', 'DODD_COUNCIL_AUTHOR_APP_ID']) delete base[k];
// The content check (council-scan.mjs, with its own self-test) needs a word list and a workspace. The stub's pull request has no commits
// to fetch, so put() saves the clean result of its head, which the check uses again; without one there is no result (STUB_GIT_URL is unset).
const wordFile = path.join(tmp, 'words.txt');
fs.writeFileSync(wordFile, 'zorblaxcorp\nquuxhost\n');
Object.assign(base, { DODD_HOME: tmp, LEAK_SCAN_DENYLIST_FILE: wordFile, LEAK_SCAN_DENYLIST_MIN_TERMS: '2' });
const scanFile = resultFile(base, 'o/r', 7);
const saveScan = (o = {}) => {
  const p = JSON.parse(fs.readFileSync(stateFile, 'utf8')).prs[7];
  fs.mkdirSync(path.dirname(scanFile), { recursive: true });
  fs.writeFileSync(scanFile, JSON.stringify({
    schema: 1, repo: 'o/r', pr: 7, head: p.head, base: { ref: p.base ?? 'stage', sha: p.baseSha ?? BASE }, text_sha256: textDigest('Pull request 7', p.body), scanned_at: '2026-12-10T10:00:00.000Z', scanner: SCANNER,
    list: { terms: 2, modified: fs.statSync(wordFile).mtime.toISOString() }, outside: false, allowlist_changed: false, counts: { files: 1, binary: 0, commits: 1 }, verdict: 'clean', reason: null, findings: [], ...o,
  }));
};
// A PASS needs a tier and an evidence check (lib/council-pass.mjs), each a child process that reads GitHub through the stub:
// world() (fixtures/council-pr-world.mjs) is the whole API surface of PR 7 for them, canned in the stub's state. Every PR given to put()
// gets it, unless a test overrides a part.
const BASE = BASE_SHA;
const world = (o = {}) => {
  const w = prWorld({ repo: REPO, number: 7, head: H('a'), ...o });
  return { prs: { 7: w.pr }, canned: w.canned };
};
const put = (st) => {
  const w = world();
  const prs = Object.fromEntries(Object.entries(st.prs ?? {}).map(([n, p]) => [n, n === '7' ? { ...w.prs[7], ...p } : p]));
  fs.writeFileSync(stateFile, JSON.stringify({ posts: [], statuses: {}, subjects: [], ...st, prs, canned: { ...w.canned, ...st.canned } }));
  if (prs[7]) saveScan();
};
const get = () => JSON.parse(fs.readFileSync(stateFile, 'utf8'));
const run = (script, args, env = {}) => spawnSync(process.execPath, [path.join(HERE, script), ...args], { encoding: 'utf8', env: { ...base, ...env } });
const REPO = 'o/r';
// The default pull request is T1, so a PASS names two reviewers unless a test says otherwise (scores: null for none).
const status = (extra, scores = '9/9') => ['--repo', REPO, '--pr', '7', '--sha', H('a'), '--state', 'PASS', ...(extra.includes('--scores') || scores === null ? [] : ['--scores', scores]), ...extra];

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
check('the description carries verdict, tier, scores, round and the binding to PR, branch and base commit', st.posts[0]?.description === `PASS T1 full review scores 9/9/8 round 2${BIND}`, st.posts[0]);
check('it prints the resulting combined status', r.stdout.includes(`dodd/council: success (PASS T1 full review scores 9/9/8 round 2${BIND})`), r.stdout);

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
r = run('council-status.mjs', status([]), { STUB_EXPECTS: 'ghs_anotherfaketoken987654321' });
check('a POST the API refuses (the app lacks statuses: write) is a failure, nothing recorded', r.status === 1 && get().posts.length === 0 && /403|failed/.test(r.stderr), r);
r = run('council-status.mjs', status([]), { STUB_CREATOR: 'mallory', STUB_CREATOR_ID: '777' });
check('the status read back is not the app\'s: exit 3, said so', r.status === 3 && /not the council app's/.test(r.stderr), r);
put({ users: { 'council-app[bot]': { id: 5001, type: 'User' } }, prs: { 7: { state: 'open', head: H('a') } } });
r = run('council-status.mjs', status([]));
check('an app bot name that resolves to a non-bot account is refused', r.status === 1 && get().posts.length === 0 && /not a bot account/.test(r.stderr), r);
put({ prs: { 7: { state: 'open', head: H('a') } } });

// --- the check pr-text: no ruleset asks for it, so a PASS needs it by name, not only no red one
for (const [name, prText, ok, why] of [
  ['never ran', [], false, /pr-text never ran/],
  ['ran only as a check of another app', [{ name: 'pr-text', app: { id: 4242 } }], false, /pr-text never ran/],
  ['was skipped', [{ name: 'pr-text', conclusion: 'skipped' }], false, /pr-text is skipped/],
  ['is red', [{ name: 'pr-text', conclusion: 'failure' }], false, /"pr-text" concluded "failure"/],
  ['is still running', [{ name: 'pr-text', status: 'in_progress', conclusion: null }], false, /"pr-text" is "in_progress"/],
  ['was cancelled by a newer run that is green', [{ name: 'pr-text', conclusion: 'cancelled' }, { name: 'pr-text' }], true],
]) {
  put({ prs: { 7: { state: 'open', head: H('a') } }, canned: world({ prText }).canned });
  r = run('council-status.mjs', status([]));
  check(`PASS when pr-text ${name}: ${ok ? 'posted' : 'refused, nothing posted'}`, ok ? r.status === 0 && get().posts.length === 1 : r.status === 1 && get().posts.length === 0 && why.test(r.stderr), r);
}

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
r = run('council-status.mjs', status(['--tier', 'T1', '--scores', `9${'/9'.repeat(150)}`]));
check('a long description is cut to 140 characters and still ends with the binding', get().posts[0]?.description.length === 140 && get().posts[0].description.endsWith(BIND) && parseBinding(get().posts[0].description)?.pr === 7, get().posts[0]?.description);
put({ prs: { 7: { state: 'open', head: H('a') } } });
r = run('council-status.mjs', status([]), { STUB_FAIL: 'statuses' });
check('a failed POST is a failure, not a pass', r.status === 1 && /failed/.test(r.stderr) && !/reading the combined status back/.test(r.stderr), r);
put({ prs: { 7: { state: 'open', head: H('a') } } });
r = run('council-status.mjs', status([]), { STUB_FAIL: `${H('a')}/status` });
check('a PR whose base commit cannot be read is refused', (put({ prs: { 7: { state: 'open', head: H('a'), baseSha: 'short' } } }), run('council-status.mjs', status([])).status === 1 && get().posts.length === 0));
// the evidence check reads the combined status first (it answers), the readback after posting is the second read (it fails)
put({ prs: { 7: { state: 'open', head: H('a') } }, canned: { [`repos/${REPO}/commits/${H('a')}/status`]: { seq: [{ sha: H('a'), total_count: 0, state: 'pending', statuses: [] }, { fail: 'HTTP 500: stub failure' }] } } });
r = run('council-status.mjs', status([]));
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
check('councilConfig: small changes are off unless exactly switched on; the environment wins', [[{}, false], [{ DODD_COUNCIL_SMALL_CHANGES: '1' }, true], [{ DODD_COUNCIL_SMALL_CHANGES: 'true' }, false], [{ DODD_MODULE_CONFIG: '{"councilSmallChanges":true}' }, true], [{ DODD_MODULE_CONFIG: '{"councilSmallChanges":"true"}' }, false], [{ DODD_MODULE_CONFIG: '{"councilSmallChanges":true}', DODD_COUNCIL_SMALL_CHANGES: '0' }, false]].every(([e, want]) => councilConfig(e).smallChanges === want));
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
{
  const small = `small change, no review needed${bindingSuffix(7, 'stage', 'b'.repeat(40))}`;
  const says = (description, pr = 7) => trustedCouncilPass(T('success', 'c', '1001', description), posters, pr);
  check('trusted: exactly the text for a small change, and it says so', small === smallChangeText(7, 'b'.repeat(40)) && says(small).ok && says(small).small === true && says(D7).small === false && !/PASS/.test(small));
  for (const [name, text] of [['a capital letter', small.replace('small', 'Small')], ['a word more', small.replace(' pr=', ' now pr=')], ['a word in front', `a ${small}`], ['two spaces', small.replace('change, ', 'change,  ')], ['a space at the end', `${small} `], ['a line break', small.replace(' pr=', '\npr=')], ['only the binding', bindingSuffix(7, 'stage', 'b'.repeat(40))], ['another verdict', D7.replace('PASS', 'FIX')], ['PASSED', D7.replace('PASS', 'PASSED')], ['a group\'s text', `merge group: council PASS on #7${bindingSuffix(7, 'stage', 'b'.repeat(40))}`]]) {
    check(`not trusted: a text that only looks like an approval (${name})`, !says(text).ok, says(text));
  }
  check('not trusted: a small change bound to another PR or branch, or posted by somebody else', !says(small, 8).ok && !says(small.replace('stage@', 'main@')).ok && !trustedCouncilPass(T('success', 'c', '777', small), posters, 7).ok && !trustedCouncilPass(T('failure', 'c', '1001', small), posters, 7).ok);
}
check('not trusted: a PASS with no binding', /not bound to a PR and base/.test(trustedCouncilPass(T('success', 'c', '1001', 'PASS T1 scores 9/9/9'), posters, 7).reason));
put({ compare: { [`${H('1')}...${H('2')}`]: 'behind', [`${H('3')}...${H('2')}`]: 'diverged', [`${H('4')}...${H('2')}`]: 'identical' } });
check('baseCovered: the base is an ancestor of the tip (ahead) or the tip itself (identical), not behind or diverged', baseCovered(REPO, H('5'), H('2'), env) && baseCovered(REPO, H('4'), H('2'), env) && !baseCovered(REPO, H('1'), H('2'), env) && !baseCovered(REPO, H('3'), H('2'), env));
put({ prs: { 7: { state: 'open', head: H('a') } } });

// --- a PASS needs the tier computed from the BASE map, and the evidence check, on the exact head (P-004; lib/council-pass.mjs)
const posted = () => get().posts.length;
const pass = (extra = [], env = {}, scores = '9/9') => run('council-status.mjs', status(extra, scores), env);
const REFUSED = (r, re) => r.status === 1 && posted() === 0 && re.test(r.stderr);
const DOCS = [{ filename: 'docs/a.md', status: 'modified' }];
put({ ...world({ files: [{ filename: '.env', status: 'added' }] }) });
r = pass();
check('no --tier: the computed tier is posted (.env is T1 by the base map)', r.status === 0 && get().posts[0]?.description === `PASS T1 full review scores 9/9${BIND}`, { r, posts: get().posts });
put({ ...world({ files: [{ filename: '.env', status: 'added' }] }) });
r = pass(['--tier', 'T3']);
check('--tier T3 below the computed T1 is refused, nothing posted', REFUSED(r, /--tier T3 is lighter than the computed tier T1/), r);
put({ ...world({ files: [{ filename: '.env', status: 'added' }] }) });
r = pass(['--tier', 'T2']);
check('--tier T2 below the computed T1 is refused too', REFUSED(r, /--tier T2 is lighter than the computed tier T1/), r);
put({ ...world({ files: DOCS, packTier: 'T3' }) });
r = pass(['--tier', 'T1']);
check('--tier above the computed tier is allowed and says both', r.status === 0 && get().posts[0]?.description === `PASS T1 (computed T3) full review scores 9/9${BIND}`, { r, posts: get().posts });
put({ ...world({ files: DOCS, packTier: 'T3' }) });
r = pass();
check('a docs-only PR computes T3', r.status === 0 && get().posts[0]?.description === `PASS T3 one review scores 9/9${BIND}`, { r, posts: get().posts });
r = run('council-status.mjs', ['--repo', REPO, '--pr', '7', '--sha', H('a'), '--state', 'FIX']);
check('FIX needs neither tier nor evidence', r.status === 0 && get().posts.at(-1)?.state === 'failure', r);

// the review the change needs: a full one names two reviewers, anything else needs one
{
  const T2 = [{ filename: 'packages/x/src/a.ts', status: 'modified' }];
  put({ ...world() });
  for (const scores of [null, '9', '9/10', '9 / 10', '9.5/10', '9/', '/9', 'good', '9 out of 10', '99/99', '10/10', '9/10/8', '8/10, 9', '9, 8/ 10']) {
    r = pass([], {}, scores);
    check(`a T1 PASS with the scores ${JSON.stringify(scores)} is refused, nothing posted`, REFUSED(r, /a full review needs two reviewers/), r);
  }
  check('the refusal shows how to write two full scores', /"10, 10"/.test(r.stderr), r);
  for (const scores of ['9/8', '9 and 9', '9, 8', '10/9', '10, 10', '8.5/9/9']) {
    put({ ...world() });
    r = pass([], {}, scores);
    check(`a T1 PASS with the scores ${scores} is recorded`, r.status === 0 && get().posts[0]?.description.startsWith(`PASS T1 full review scores ${scores}`), r);
  }
  put({ ...world({ files: T2, packTier: 'T2' }) });
  r = pass([], {}, '9');
  check('a T2 PASS needs one reviewer and says so', r.status === 0 && get().posts[0]?.description === `PASS T2 one review scores 9${BIND}`, { r, posts: get().posts });
  put({ ...world({ files: T2, packTier: 'T1' }) });
  r = pass(['--tier', 'T1'], {}, '9');
  check('a T2 change passed as T1 needs two', REFUSED(r, /two reviewers \(--tier T1\)/), r);
  const outside = world({ files: T2, packTier: 'T2' });
  outside.prs[7].author = 42;
  put({ ...outside });
  r = pass([], {}, '9');
  check('a T2 change from outside our own accounts needs two', REFUSED(r, /two reviewers \(it does not come from our own accounts\)/), r);
  put({ ...world({ files: T2, packTier: 'T2', canned: { [`repos/${REPO}/contents/.github/review-rule.json?ref=${BASE}`]: { fail: 'HTTP 502: bad gateway' } } }) });
  r = pass();
  check('a review rule that cannot be read: refused, nothing posted', REFUSED(r, /cannot compute the review tier/), r);
  check('scoreCount', scoreCount('9') === 1 && scoreCount('9/9/8') === 3 && scoreCount('') === null && scoreCount(undefined) === null && scoreCount('9/11') === null && scoreCount('10, 10') === 2 && scoreCount('10/10') === null);
}

// the evidence pack's tier
put({ ...world({ files: [{ filename: '.env', status: 'added' }], packTier: 'T2' }) });
r = pass();
check('an evidence pack tier (T2) below the computed tier (T1) is refused', REFUSED(r, /evidence pack says T2, which is lighter than the computed tier T1/), r);
put({ ...world({ files: [{ filename: '.env', status: 'added' }], packTier: 'T1' }) });
check('an evidence pack at the computed tier passes', pass().status === 0);

// the evidence check itself
put({ ...world({ body: 'no pack here' }) });
r = pass();
check('a PR with no evidence pack is refused', REFUSED(r, /evidence check --pr 7 does not pass.*NO_PACK/), r);
put({ ...world({ body: packBody(H('d'), 'T1') }) });
r = pass();
check('an evidence pack for another head is refused', REFUSED(r, /evidence check --pr 7 does not pass.*HEAD_MISMATCH/), r);
put({ ...world({ ciConclusion: 'failure' }) });
r = pass();
check('an evidence check with failing CI is refused', REFUSED(r, /evidence check --pr 7 does not pass.*CI_NOT_SUCCESS/), r);
put({ ...world({ body: packBody(H('a'), 'T1', { checks: [{ command: 'node a.mjs', argv: ['node', 'a.mjs'], cwd: '.', exit_code: 1, started_at: '2026-12-10T10:00:00Z', ended_at: '2026-12-10T10:01:00Z', after_last_edit: true, head: H('a'), clean: true }] }) }) });
r = pass();
check('an evidence pack with a failed check is refused', REFUSED(r, /evidence check --pr 7 does not pass.*CHECK_FAILED/), r);

// the base map decides: a PR that edits the map in its head to lower its own tier does not
const LOWERED = JSON.stringify({ ...JSON.parse(MAP_TEXT), tiers: [{ id: 'all', tier: 'T3', class: 'docs', paths: ['**'] }] });
put({ ...world({ files: [{ filename: '.env', status: 'added' }], packTier: 'T2', canned: { [`repos/${REPO}/contents/.github/path-map.json?ref=${H('a')}`]: { type: 'file', encoding: 'base64', content: b64(LOWERED) } } }) });
r = pass(['--tier', 'T2']);
check('the map in the PR head (all T3) cannot lower the tier: T1 from the base map, so --tier T2 and a T2 pack are refused', REFUSED(r, /--tier T2 is lighter than the computed tier T1/), r);
check('the map was read only at the base commit, never at the head', get().calls.some((c) => c.includes(`ref=${BASE}`)) && !get().calls.some((c) => c.includes(`ref=${H('a')}`)), get().calls);
put({ ...world({ files: [{ filename: '.env', status: 'added' }], packTier: 'T1', canned: { [`repos/${REPO}/contents/.github/path-map.json?ref=${H('a')}`]: { type: 'file', encoding: 'base64', content: b64(LOWERED) } } }) });
r = pass(['--tier', 'T1']);
check('...and with the right tier it passes as T1', r.status === 0 && get().posts[0]?.description === `PASS T1 full review scores 9/9${BIND}`, { r, posts: get().posts });

// a base map that cannot be used is never a lower tier
const MAPURL = `repos/${REPO}/contents/.github/path-map.json?ref=${BASE}`;
for (const [name, entry, re] of [
  ['absent at the base commit', { fail: 'HTTP 404: Not Found' }, /cannot compute the review tier.*base path map/],
  ['a symlink at the base commit', { type: 'symlink', encoding: 'base64', content: b64('x') }, /not a readable regular file/],
  ['an unknown schema', { type: 'file', encoding: 'base64', content: b64(JSON.stringify({ ...JSON.parse(MAP_TEXT), schema: 2 })) }, /unknown schema/],
  ['not JSON', { type: 'file', encoding: 'base64', content: b64('{') }, /base path map cannot be used/],
]) {
  put({ ...world({ canned: { [MAPURL]: entry } }) });
  r = pass();
  check(`a base map that is ${name}: refused, no tier, nothing posted`, REFUSED(r, re), r);
}

// the PR moves while it is checked
put({ prs: { 7: { state: 'open', head: H('a'), headSeq: [H('a'), H('a'), H('a'), H('a'), H('e')] } } });
r = pass();
check('a head that moves between the check and the post is refused (read again right before posting)', REFUSED(r, /moved while it was checked \(head eeeeeee/), r);
// the head moves to another commit that has a PR's worth of API answers (its own trees and CI) while the tier is computed
put({ prs: { 7: { state: 'open', head: H('a'), headSeq: [H('a'), H('e')] } }, canned: world({ head: H('e') }).canned });
r = pass();
check('a head that moves while the tier is computed is refused: the tier was computed on another commit', REFUSED(r, /tier was computed on eeeeeee, not on --sha aaaaaaa/), r);
put({ prs: { 7: { state: 'open', head: H('a'), baseSeq: [BASE, BASE, BASE, BASE, 'd'.repeat(40)] } } });
r = pass();
check('a base that moves between the check and the post is refused', REFUSED(r, /moved while it was checked/), r);

{
  const D = 'd'.repeat(40);
  put({ prs: { 7: { state: 'open', head: H('a'), baseSeq: [BASE, D, D, D] } }, canned: world({ baseSha: D }).canned });
  r = pass();
  check('a base that moves while the tier is computed is refused: the tier was computed on another base', REFUSED(r, /tier was computed on base ddddddd, not on bbbbbbb/), r);
}

// --- a PASS needs a clean result of the content check for exactly this head and base (lib/council-scan.mjs)
{
  const FOUND = { verdict: 'found', findings: [{ rule: 'denylist', file: 'docs/a.md', line: 3 }] };
  const fresh = (pr = {}) => put({ prs: { 7: { state: 'open', head: H('a'), ...pr } } });
  fresh();
  saveScan(FOUND);
  r = pass();
  check('a finding in the content: refused, nothing posted, no place or word in the message', REFUSED(r, /refused: the content check found a listed word in 1 place/) && !/docs\/a|zorblax|quuxhost/.test(r.stderr + r.stdout), r);
  for (const [name, o, env] of [
    ['no saved result and no way to make one', null, {}],
    ['a saved result for another head', { head: H('e') }, {}],
    ['a saved result for another base commit', { base: { ref: 'stage', sha: 'd'.repeat(40) } }, {}],
    ['a saved result of another scanner', { scanner: 'council-scan/0' }, {}],
    ['a saved result of a longer word list', { list: { terms: 3, modified: '2026-12-10T10:00:00.000Z' } }, {}],
    ['a saved "not checked"', { verdict: 'not-checked', reason: 'time' }, {}],
    ['a saved result that cannot be read', { schema: 9 }, {}],
  ]) {
    fresh();
    if (o) saveScan(o);
    else fs.rmSync(scanFile);
    r = pass([], env);
    check(`${name}: refused, nothing posted`, REFUSED(r, /refused: the content check has no result for aaaaaaa: the commits could not be fetched/), r);
  }
  fresh();
  r = pass([], { LEAK_SCAN_DENYLIST_FILE: '' });
  check('no word list configured: refused, and the message says what to set', REFUSED(r, /set LEAK_SCAN_DENYLIST_FILE to the path.*set LEAK_SCAN_DENYLIST_MIN_TERMS to the number/), r);
  fresh();
  r = pass([], { LEAK_SCAN_DENYLIST_MIN_TERMS: '' });
  check('no smallest number of words configured: refused, and the message says what to set', REFUSED(r, /set LEAK_SCAN_DENYLIST_MIN_TERMS to the number/), r);
  for (const word of ['FIX', 'HOLD']) {
    fresh();
    fs.rmSync(scanFile);
    r = run('council-status.mjs', ['--repo', REPO, '--pr', '7', '--sha', H('a'), '--state', word], { LEAK_SCAN_DENYLIST_FILE: '' });
    check(`${word} needs no content check`, r.status === 0 && get().posts.length === 1, r);
  }
  // from outside: clean posts the usual PASS, and the two refusals cannot be told apart
  fresh({ headRepo: 'someone/r' });
  saveScan({ outside: true });
  r = pass();
  check('a clean pull request from outside gets the same status as any other', r.status === 0 && get().posts[0]?.description === `PASS T1 full review scores 9/9${BIND}`, { r, posts: get().posts });
  const [found, unread] = [FOUND, { verdict: 'not-checked', reason: 'time' }].map((o) => {
    fresh({ headRepo: 'someone/r' });
    saveScan({ outside: true, ...o });
    return pass();
  });
  check('from outside, found and not checked are refused in the same words, nothing posted', REFUSED(found, /the content check has no clean result for aaaaaaa/) && found.stderr === unread.stderr && found.stdout === unread.stdout && unread.status === 1, [found, unread]);
  fresh();
}

// --- council-status must run from trusted code: never from a checkout that contains the PR's head
{
  const real = spawnSync('git', ['-c', 'safe.directory=*', 'rev-parse', 'HEAD'], { cwd: path.join(HERE, '..', '..'), encoding: 'utf8' }).stdout.trim();
  if (SHA_RE.test(real)) {
    put({ prs: { 7: { state: 'open', head: real } }, canned: world({ head: real }).canned });
    r = run('council-status.mjs', ['--repo', REPO, '--pr', '7', '--sha', real, '--state', 'PASS', '--scores', '9/9']);
    check('a PASS on a head that is in the history of the running checkout is refused (run from the installed core or the stage checkout)', REFUSED(r, /this checkout contains the PR's head/), r);
    put({ prs: { 7: { state: 'open', head: real } }, canned: world({ head: real }).canned });
    r = run('council-status.mjs', ['--repo', REPO, '--pr', '7', '--sha', real, '--state', 'FIX']);
    check('a FIX on that head is not affected (only a PASS needs trusted code)', r.status === 0, r);
  }
  check('runsFromHead: a commit this checkout does not have is not the PR\'s code', runsFromHead(H('1')) === false);
  check('runsFromHead: this checkout\'s own HEAD is', SHA_RE.test(spawnSync('git', ['-c', 'safe.directory=*', 'rev-parse', 'HEAD'], { cwd: path.join(HERE, '..', '..'), encoding: 'utf8' }).stdout.trim()) ? runsFromHead('HEAD') === true : true);
}

// --- a checkout without its dependencies cannot load yaml: the message says what to do, and it is not a transient failure
{
  let err = null;
  try { lintHeadWorkflow({ repo: REPO, headSha: H('a'), baseSha: BASE, load: () => { throw new Error("Cannot find module 'yaml'"); } }); } catch (e) { err = e; }
  check('a missing yaml package: "run from a checkout with dependencies installed"', !!err && /yaml package cannot be loaded.*Cannot find module.*run from a checkout with dependencies installed/.test(err.message) && err.permanent === true, err?.message);
  check('loadYaml passes a working yaml through', loadYaml(() => 'yaml') === 'yaml');
}

// --- a PR that changes ci.yml defines its own gates: its file must pass the BASE's workflow lint (lib/ci-attest.mjs)
const ROGUE = `${CI_TEXT.trimEnd()}\n\n  rogue:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo not gated\n`;
const CIPATH = `repos/${REPO}/contents/.github/workflows/ci.yml?ref=${H('a')}`;
put({ ...world({ headCi: CI_TEXT }) });
r = pass();
check('a PR that changes ci.yml, whose head passes the base lint: allowed', r.status === 0, r);
put({ ...world({ headCi: ROGUE }) });
r = pass();
check('a head ci.yml with a job that is neither gated nor always-run fails the base lint: refused, nothing posted', REFUSED(r, /ci\.yml fails the base's workflow lint \(.*rogue/), r);
put({ ...world({ files: [{ filename: 'ops/scripts/x.mjs', status: 'modified' }], packTier: 'T2', headCi: ROGUE }) });
r = pass();
check('...but a PR that does not change ci.yml is not linted (its head file may only be behind the base)', r.status === 0, r);
put({ ...world({ canned: { [CIPATH]: { fail: 'HTTP 404: Not Found' } } }) });
r = pass();
check('a PR whose head has no ci.yml: refused', REFUSED(r, /fails the base's workflow lint \(the head has no \.github\/workflows\/ci\.yml/), r);
put({ ...world({ canned: { [CIPATH]: { fail: 'HTTP 500: stub failure' } } }) });
r = pass();
check('a head ci.yml that cannot be read: refused (no PASS on a lint that did not run)', REFUSED(r, /cannot lint the head's .*ci\.yml with the base's lint/), r);
put({ ...world({ headCi: 'jobs: [unclosed' }) });
r = pass();
check('a head ci.yml that is not YAML: refused', REFUSED(r, /ci\.yml fails the base's workflow lint \(the head's .* cannot be parsed/), r);
const lowerLint = `${CI_TEXT.replace(/\n  ci-summary:\n    if: \$\{\{ always\(\) \}\}/, '\n  ci-summary:\n    if: ${{ success() }}')}`;
put({ ...world({ headCi: lowerLint }) });
r = pass();
check('a head ci.yml whose ci-summary is not if: always(): refused', REFUSED(r, /must run with exactly if: always\(\)/), r);

console.log(`council-status selftest: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
