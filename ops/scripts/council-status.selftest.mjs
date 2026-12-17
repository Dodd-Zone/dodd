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
import { normalizeState, SHA_RE } from './lib/council.mjs';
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
check('the description carries verdict, tier, scores and round', st.posts[0]?.description === 'PASS T1 scores 9/9/8 round 2', st.posts[0]);
check('it prints the resulting combined status', /dodd\/council: success \(PASS T1 scores 9\/9\/8 round 2\)/.test(r.stdout), r.stdout);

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
  check(`${word} posts ${state}`, r.status === 0 && get().posts[0]?.state === state && get().posts[0]?.description === word, get().posts);
}
put({ prs: { 7: { state: 'open', head: H('a') } } });
r = run('council-status.mjs', status(['--tier', 'T1', '--scores', 'x'.repeat(300)]));
check('a long description is cut to 140 characters', get().posts[0]?.description.length === 140, get().posts[0]?.description.length);
put({ prs: { 7: { state: 'open', head: H('a') } } });
r = run('council-status.mjs', status([]), { STUB_FAIL: 'statuses' });
check('a failed POST is a failure, not a pass', r.status === 1 && /failed/.test(r.stderr), r);

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`council-status selftest: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
