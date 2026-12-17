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
import { BOT_POSTER, baseCovered, bindingSuffix, councilStatusOf, loadPosters, normalizeState, parseBinding, parsePosters, SHA_RE, trustedCouncilPass } from './lib/council.mjs';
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
const base = { ...process.env, DODD_GH_BIN: path.join(HERE, 'fixtures', 'council-gh-stub.mjs'), STUB_STATE: stateFile };
for (const k of ['GH_TOKEN', 'GITHUB_TOKEN', 'DODD_GH_ACCOUNTS', 'STUB_FAIL']) delete base[k];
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
check('parsePosters: numeric user ids only (a login is ignored: fails closed)', JSON.stringify([...parsePosters(' 12,34; 56  alice 7x ')]) === '["12","34","56"]' && parsePosters('').size === 0 && parsePosters(undefined).size === 0);
const T = (state, creator, creatorId, description = D7) => ({ state, description, creator, creatorId }); // what councilStatusOf returns
const posters = parsePosters('1001');
check('trusted: success from an allowlisted id (its login may change) bound to this PR into stage', trustedCouncilPass(cs, posters, 7).ok && trustedCouncilPass(T('success', 'renamed-login', '1001'), posters, 7).ok);
check('not trusted: an empty allowlist fails closed', !trustedCouncilPass(cs, new Set(), 7).ok && /empty or unset/.test(trustedCouncilPass(cs, new Set(), 7).reason));
check('not trusted: an id outside the allowlist, even with a listed login-like name', /not in COUNCIL_STATUS_POSTERS/.test(trustedCouncilPass(T('success', 'coordinator', '2002'), posters, 7).reason));
check(`not trusted: ${BOT_POSTER}, even when its id is listed`, !trustedCouncilPass(T('success', BOT_POSTER, '41898282'), parsePosters('41898282'), 7).ok && /github-actions\[bot\]/.test(trustedCouncilPass(T('success', BOT_POSTER, '41898282'), parsePosters('41898282'), 7).reason));
check('not trusted: no creator, no status, failure, pending', !trustedCouncilPass(T('success', undefined, null), posters, 7).ok && !trustedCouncilPass(null, posters, 7).ok && !trustedCouncilPass(T('failure', 'c', '1001'), posters, 7).ok && !trustedCouncilPass(T('pending', 'c', '1001'), posters, 7).ok);
check('not trusted: a PASS bound to another PR (a status copied from PR 8 to PR 7)', /given to PR #8, not #7/.test(trustedCouncilPass(T('success', 'c', '1001', `PASS${bindingSuffix(8, 'stage', 'b'.repeat(40))}`), posters, 7).reason));
check('not trusted: a PASS given against another branch (a stacked PR reviewed against its lower layer)', /against feat\/lower, not stage/.test(trustedCouncilPass(T('success', 'c', '1001', `PASS${bindingSuffix(7, 'feat/lower', 'b'.repeat(40))}`), posters, 7).reason));
check('not trusted: a PASS with no binding', /not bound to a PR and base/.test(trustedCouncilPass(T('success', 'c', '1001', 'PASS T1 scores 9/9/9'), posters, 7).reason));
put({ variables: { COUNCIL_STATUS_POSTERS: '11 22' } });
check('loadPosters: the repository variable through the API; a shell environment value is never used; unreadable is nobody',
  [...loadPosters(REPO, { ...env, COUNCIL_STATUS_POSTERS: '999' })].join() === '11,22' && loadPosters(REPO, { ...env, STUB_FAIL: 'variables' }).size === 0);
put({ compare: { [`${H('1')}...${H('2')}`]: 'behind', [`${H('3')}...${H('2')}`]: 'diverged', [`${H('4')}...${H('2')}`]: 'identical' } });
check('baseCovered: the base is an ancestor of the tip (ahead) or the tip itself (identical), not behind or diverged', baseCovered(REPO, H('5'), H('2'), env) && baseCovered(REPO, H('4'), H('2'), env) && !baseCovered(REPO, H('1'), H('2'), env) && !baseCovered(REPO, H('3'), H('2'), env));
put({ prs: { 7: { state: 'open', head: H('a') } } });

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`council-status selftest: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
