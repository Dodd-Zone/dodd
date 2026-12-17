#!/usr/bin/env node
// Self-test for council-gate.mjs, the merge_group job of ci.yml: which PRs a merge group
// holds, and the `dodd/council` verdict it posts on the group commit (success only when
// every PR is open with a council success on its current head).
//
//   node ops/scripts/council-gate.selftest.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { prNumbersFromSubjects, judgeGroup } from './council-gate.mjs';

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
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'council-gate-selftest-'));
const stateFile = path.join(tmp, 'state.json');
// gh is a stub script over a JSON state file (fixtures/council-gh-stub.mjs), so nothing reaches GitHub.
const base = { ...process.env, DODD_GH_BIN: path.join(HERE, 'fixtures', 'council-gh-stub.mjs'), STUB_STATE: stateFile };
for (const k of ['GH_TOKEN', 'GITHUB_TOKEN', 'DODD_GH_ACCOUNTS', 'STUB_FAIL']) delete base[k];
const put = (st) => fs.writeFileSync(stateFile, JSON.stringify({ posts: [], statuses: {}, subjects: [], prs: {}, ...st }));
const get = () => JSON.parse(fs.readFileSync(stateFile, 'utf8'));
const run = (script, args, env = {}) => spawnSync(process.execPath, [path.join(HERE, script), ...args], { encoding: 'utf8', env: { ...base, ...env } });
const REPO = 'o/r';

// --- council-gate: which PRs are in the group
check('PR numbers come from the merge commits only, in order, once',
  JSON.stringify(prNumbersFromSubjects(['Fix a thing', 'Merge pull request #12 from o/x', 'Merge pull request #9 from o/y', 'Merge pull request #12 from o/x', 'Merge branch stage'])) === '[12,9]');

// --- council-gate: the verdict
const ok = (extra = {}) => ({ prs: { 12: { state: 'open', head: H('1') }, 9: { state: 'open', head: H('2') } }, statuses: { [H('1')]: [{ context: 'dodd/council', state: 'success', description: 'PASS' }], [H('2')]: [{ context: 'dodd/council', state: 'success', description: 'PASS' }] }, subjects: ['Merge pull request #12 from o/x', 'Merge pull request #9 from o/y'], ...extra });
const gate = (env = {}) => run('council-gate.mjs', ['--repo', REPO, '--base', H('c'), '--head', H('d')], env);
put(ok());
let r;
let st;
r = gate();
st = get();
check('every PR passed on its head: exit 0 and success on the group sha', r.status === 0 && st.posts.length === 1 && st.posts[0].sha === H('d') && st.posts[0].state === 'success', { r, posts: st.posts });
check('the success description names the PRs', /#12, #9/.test(st.posts[0]?.description ?? ''), st.posts[0]);

put(ok({ statuses: { [H('1')]: [{ context: 'dodd/council', state: 'success' }] } }));
r = gate();
check('a PR with no council status on its head: failure on the group sha, exit 1', r.status === 1 && get().posts[0]?.state === 'failure' && /#9 has no dodd\/council status/.test(get().posts[0]?.description), { r, posts: get().posts });
put(ok({ prs: { 12: { state: 'open', head: H('3') }, 9: { state: 'open', head: H('2') } } }));
r = gate();
check('a PR whose head moved after PASS (the new head has no status): failure', r.status === 1 && get().posts[0]?.state === 'failure' && /#12 has no dodd\/council status/.test(get().posts[0]?.description), get().posts);
put(ok({ statuses: { [H('1')]: [{ context: 'dodd/council', state: 'failure' }], [H('2')]: [{ context: 'dodd/council', state: 'success' }] } }));
r = gate();
check('a council FIX: failure', r.status === 1 && /council is failure/.test(get().posts[0]?.description), get().posts);
put(ok({ statuses: { [H('1')]: [{ context: 'dodd/council', state: 'pending' }], [H('2')]: [{ context: 'dodd/council', state: 'success' }] } }));
r = gate();
check('a council HOLD: failure', r.status === 1 && /council is pending/.test(get().posts[0]?.description), get().posts);
put(ok({ prs: { 12: { state: 'closed', head: H('1') }, 9: { state: 'open', head: H('2') } } }));
r = gate();
check('a PR that is no longer open: failure', r.status === 1 && /#12 is closed/.test(get().posts[0]?.description), get().posts);
put(ok({ subjects: ['Fix a thing'] }));
r = gate();
check('no PR found in the group is a failure, never a pass', r.status === 1 && get().posts[0]?.state === 'failure' && /no pull request found/.test(get().posts[0]?.description), { r, posts: get().posts });
put(ok());
r = gate({ STUB_FAIL: 'compare' });
check('a failed commit listing is a failure', r.status === 1 && get().posts[0]?.state === 'failure', { r, posts: get().posts });
put(ok());
r = gate({ STUB_FAIL: 'pulls/9' });
check('a failed PR lookup is a failure', r.status === 1 && get().posts[0]?.state === 'failure', { r, posts: get().posts });
put(ok());
r = run('council-gate.mjs', ['--repo', REPO, '--base', H('c'), '--head', H('d'), '--dry-run']);
check('--dry-run decides and posts nothing', r.status === 0 && get().posts.length === 0 && /success/.test(r.stdout), r);
check('council-gate: exit 2 without a head', run('council-gate.mjs', ['--repo', REPO]).status === 2);
// the pure verdict, with injected lookups
const v = judgeGroup({ repo: REPO, base: H('c'), head: H('d'), env: {}, subjects: ['Merge pull request #5 from o/z'], pr: () => ({ state: 'open', head: H('5') }), council: () => ({ state: 'success' }) });
check('judgeGroup: one PR passed', v.ok && v.prs.length === 1 && v.summary === 'council PASS on #5', v);

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`council-gate selftest: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
