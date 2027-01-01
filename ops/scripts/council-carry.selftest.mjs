#!/usr/bin/env node
// Self-test for council-carry.mjs: which merges of `stage` keep a council PASS. The commits are real (a small git repository in a
// temporary folder); gh is the stub over a JSON state file (fixtures/council-gh-stub.mjs).
//
//   node ops/scripts/council-carry.selftest.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { PROOF_WINDOW_MS, carryOnce, cleanStageMerge, mergedHeads, reviewedTier } from './council-carry.mjs';
import { reportOnce } from './council-queue-reporter.mjs';
import { appEnv, councilConfig, trustedPosters } from './lib/council.mjs';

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
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'council-carry-selftest-'));
process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 }));

// --- the repository
const repo = path.join(tmp, 'repo');
const gitEnv = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_/i.test(k))), GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
let clock = 1700000000; // every commit gets a later date: the order of several merge bases does not depend on the machine
const git = (...args) => {
  const at = `${clock += 60} +0000`;
  const r = spawnSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'core.autocrlf=false', ...args], { env: { ...gitEnv, GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at }, encoding: 'utf8', windowsHide: true });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}${r.stdout}`);
  return r.stdout.trim();
};
const write = (files) => { for (const [f, t] of Object.entries(files)) fs.writeFileSync(path.join(repo, f), t); };
const commit = (files, message) => { write(files); git('add', '-A'); git('commit', '-q', '--allow-empty', '-m', message); return git('rev-parse', 'HEAD'); };
const from = (rev) => git('checkout', '-q', '--detach', rev);
const LINES = Array.from({ length: 30 }, (_, i) => `line ${i + 1}`);
const text = (over = {}) => LINES.map((l, i) => over[i + 1] ?? l).join('\n') + '\n';
fs.mkdirSync(repo);
git('init', '-q', '-b', 'stage');
const root = commit({ 'a.txt': text(), 'b.txt': 'b\n' }, 'root');
const stage1 = commit({ 'a.txt': text({ 2: 'stage 2' }), 'c.txt': 'c\n' }, 'stage one');
const stage2 = commit({ 'c.txt': 'c2\n' }, 'stage two');
from(root);
const approved = commit({ 'a.txt': text({ 28: 'pr 28' }), 'd.txt': 'd\n' }, 'the reviewed change');
const merge = (base, other, edit) => {
  from(base);
  git('merge', '-q', '--no-ff', '--no-commit', other);
  if (edit) edit();
  git('add', '-A');
  git('commit', '-q', '-m', 'Merge stage');
  return git('rev-parse', 'HEAD');
};
const clean = merge(approved, stage1);
const cleanTwice = merge(clean, stage2);
const extraFile = merge(approved, stage1, () => write({ 'evil.txt': 'not reviewed\n' }));
const changedLine = merge(approved, stage1, () => write({ 'd.txt': 'not reviewed\n' }));
from(root);
const elsewhere = commit({ 'e.txt': 'e\n' }, 'a branch that is not stage');
const otherBranch = merge(approved, elsewhere);
const swapped = merge(stage1, approved);
from(stage1);
const rebased = commit({ 'a.txt': text({ 2: 'stage 2', 28: 'pr 28' }), 'd.txt': 'd\n' }, 'the reviewed change, rebased');
const three = git('commit-tree', `${clean}^{tree}`, '-p', approved, '-p', stage1, '-p', stage2, '-m', 'three parents');
const ours = git('commit-tree', `${approved}^{tree}`, '-p', approved, '-p', stage1, '-m', 'takes nothing from stage');
from(root);
const conflicting = commit({ 'a.txt': text({ 2: 'pr 2' }) }, 'touches the line stage changed');
from(conflicting);
spawnSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'merge', '-q', stage1], { env: gitEnv, windowsHide: true });
const solved = commit({ 'a.txt': text({ 2: 'solved by hand' }) }, 'Merge stage, conflict solved');
check('fixture: the conflict was real, and the solved merge has two parents', git('rev-list', '--no-walk', '--parents', solved).split(' ').length === 3);
// An unfinished state of a landed branch is in the history of stage, but stage never pointed at it.
const land = (branch) => { git('checkout', '-q', 'stage'); git('merge', '-q', '--no-ff', '-m', 'Merge pull request', branch); return git('rev-parse', 'HEAD'); };
from(root);
const fix = commit({ 'b.txt': 'fixed\n' }, 'the fix');
from(root);
const takesFix = commit({ 'b.txt': 'fixed\n' }, 'work in progress: take the fix');
const undoesFix = commit({ 'b.txt': 'b\n' }, 'work in progress: undo it');
const stage3 = land(fix);
const landedLater = land(merge(undoesFix, stage3));
from(merge(takesFix, stage3));
const approvedB = commit({ 'g.txt': 'g\n' }, 'another reviewed change');
const oldState = merge(approvedB, undoesFix);
const honest = merge(approvedB, landedLater);
check('fixture: the unfinished state brings the old line back, although stage and the approved commit have the fix', git('show', `${oldState}:b.txt`) === 'b' && git('show', `${approvedB}:b.txt`) === 'fixed' && git('show', 'refs/heads/stage:b.txt') === 'fixed' && git('merge-base', '--is-ancestor', undoesFix, 'refs/heads/stage') === '');
// stage itself had a line, took it back, and got it again from a branch the approved commit also holds
git('checkout', '-q', 'stage');
const had = commit({ 'h.txt': 'good\n' }, 'stage: good');
from(landedLater);
const sameLine = commit({ 'h.txt': 'good\n' }, 'a branch with the same line');
git('checkout', '-q', 'stage');
const tookBack = commit({ 'h.txt': 'old\n' }, 'stage: old again');
from(tookBack);
git('merge', '-q', '--no-ff', '--no-commit', '-X', 'theirs', sameLine);
write({ 'h.txt': 'good\n' });
git('add', '-A');
git('commit', '-q', '-m', 'the branch, landed');
git('branch', '-f', 'stage', 'HEAD');
from(merge(sameLine, had));
const approvedC = commit({ 'i.txt': 'i\n' }, 'a third reviewed change');
const takenBack = merge(approvedC, tookBack);
git('tag', 'stage', elsewhere); // a tag with the branch's name must not stand in for it
from(root);

// --- the proof
const url = pathToFileURL(repo).href;
const dir = path.join(tmp, 'cache', 'repo.git');
const prove = (head, reviewed = approved) => { try { return cleanStageMerge({ dir, url, head, reviewed }); } catch (e) { return { threw: e.message }; } };
check('a clean merge of stage is accepted', prove(clean).ok === true, prove(clean));
check('a second clean merge on top is accepted against the first', prove(cleanTwice, clean).ok === true, prove(cleanTwice, clean));
const refuses = (name, res, why) => check(`refused: ${name}`, res.ok === false && why.test(res.why), res);
refuses('one more file in the merge commit', prove(extraFile), /more than the clean merge/);
refuses('a reviewed file changed in the merge commit', prove(changedLine), /more than the clean merge/);
refuses('a merge that leaves the changes of stage out', prove(ours), /more than the clean merge/);
refuses('a conflict solved by hand', prove(solved, conflicting), /without a conflict/);
refuses('a merge of a branch that is not stage, also when a tag is called stage', prove(otherBranch), /never pointed at/);
refuses('an unfinished commit of a branch that landed in stage', prove(oldState, approvedB), /never pointed at/);
check('the same pull request with an honest merge of stage is accepted', prove(honest, approvedB).ok === true, prove(honest, approvedB));
refuses('a real older state of stage that would undo something when it lands', prove(takenBack, approvedC), /would not land in stage as the approved commit does/);
refuses('a rebase', prove(rebased), /1 parent/);
refuses('three parents', prove(three), /3 parent/);
refuses('the approved commit as the second parent', prove(swapped), /first parent/);
refuses('two merges at once, against the commit before both', prove(cleanTwice), /first parent/);
check('an unknown commit or an unreachable repository throws: nothing is known', /git fetch failed/.test(prove('9'.repeat(40)).threw ?? '')
  && /git fetch failed/.test((() => { try { cleanStageMerge({ dir, url: `${url}-gone`, head: clean, reviewed: approved }); } catch (e) { return e.message; } })() ?? ''));
check('the copy is made again, bare and without hooks', prove(clean).ok === true && fs.existsSync(path.join(dir, 'HEAD')) && !fs.existsSync(path.join(dir, 'hooks')) && !fs.existsSync(path.join(dir, 'a.txt')));
fs.writeFileSync(path.join(dir, 'HEAD.lock'), '');
fs.rmSync(path.join(dir, 'objects'), { recursive: true });
check('a damaged copy fails once and is made new', /git \w+ failed/.test(prove(clean).threw ?? '') && prove(clean).ok === true);
check('reviewedTier reads what council-status writes', reviewedTier('PASS T1 (computed T2) scores 9 pr=7') === 'T1' && reviewedTier('PASS T3 carried from abcdef1 pr=7') === 'T3' && reviewedTier('PASS scores 9') === null && reviewedTier('FIX T1') === null);

// --- the whole pass, over the stub
const TOKEN = 'ghs_selftesttoken0123456789';
const tokenScript = path.join(tmp, 'token.mjs');
fs.writeFileSync(tokenScript, `process.stdout.write('${TOKEN}\\n');`);
const stateFile = path.join(tmp, 'state.json');
const env0 = { ...process.env, DODD_GH_BIN: path.join(HERE, 'fixtures', 'council-gh-stub.mjs'), STUB_STATE: stateFile, STUB_EXPECTS: TOKEN, DODD_COUNCIL_APP_ID: '9001', DODD_COUNCIL_APP_BOT_ID: '5001', DODD_COUNCIL_APP_BOT: 'council-app[bot]', DODD_COUNCIL_APP_TOKEN_CMD: JSON.stringify([process.execPath, tokenScript]) };
for (const k of ['GH_TOKEN', 'GITHUB_TOKEN', 'DODD_GH_ACCOUNTS', 'STUB_FAIL', 'DODD_MODULE_CONFIG', 'DODD_COUNCIL_REPO', 'DODD_COUNCIL_AUTHOR_APP_ID', 'STUB_CREATOR', 'STUB_CREATOR_ID']) delete env0[k];
const cfg = councilConfig(env0);
const env = appEnv(env0, cfg);
const BASE = 'b'.repeat(40);
const status = (over = {}) => ({ context: 'dodd/council', state: 'success', description: `PASS T1 scores 9/9 round 1 pr=7 base=stage@${BASE}`, target_url: 'https://example.invalid/review', creator: { login: 'council-app[bot]', id: 5001 }, ...over });
const put = ({ head = clean, parents = [approved, stage1], old = status(), statuses = {}, pr = {}, ...st } = {}) => fs.writeFileSync(stateFile, JSON.stringify({
  posts: [], queue: null, prs: { 7: { state: 'open', head, baseSha: BASE, ...pr } }, statuses: { [parents[0]]: old ? [old] : [], ...statuses }, openPrs: [{ number: 7, head, parents }], ...st,
}));
const get = () => JSON.parse(fs.readFileSync(stateFile, 'utf8'));
const tierOf = (over = {}) => (_repo, number) => ({ tier: 'T1', headSha: get().prs[number].head, baseSha: BASE, files: [{ path: 'a.txt' }], ...over });
const run = (over = {}) => carryOnce({ repo: 'o/r', env, cfg, posters: trustedPosters(env0, cfg), dir, url, tierOf: tierOf(), ...over });

put();
let rows = run();
let posts = get().posts;
check('a clean merge: the PASS is posted on the new head, with its tier, where it came from, the binding and the review link', rows.length === 1 && rows[0].outcome === 'carried' && posts.length === 1 && posts[0].sha === clean && posts[0].state === 'success'
  && posts[0].description === `PASS T1 carried from ${approved.slice(0, 7)} pr=7 base=stage@${BASE}` && posts[0].target_url === 'https://example.invalid/review' && posts[0].token === true, { rows, posts });
check('the next run does nothing: the head has its status', run().length === 0 && get().posts.length === 1);
put({ head: cleanTwice, parents: [clean, stage2], old: status({ description: posts[0].description }) });
rows = run();
check('a carried PASS is carried again over the next clean merge', rows[0]?.outcome === 'carried' && get().posts[0].description.startsWith(`PASS T1 carried from ${clean.slice(0, 7)} `), rows);
for (const [text, want] of [['PASS T1 full review scores 9/9 round 1', 'PASS T1 full review'], ['PASS T1 (computed T3) full review scores 9/9', 'PASS T1 full review'], ['PASS T1 one review carried from abcdef1', 'PASS T1 one review'], ['PASS T1 scores full review', 'PASS T1']]) {
  put({ old: status({ description: `${text} pr=7 base=stage@${BASE}` }) });
  run();
  check(`the carried PASS names the review of the old one, if that does: "${text}"`, get().posts[0]?.description === `${want} carried from ${approved.slice(0, 7)} pr=7 base=stage@${BASE}`, get().posts);
}
put();
rows = run({ dryRun: true });
check('a dry run posts nothing', rows[0]?.outcome === 'would-carry' && get().posts.length === 0, rows);

const nothing = (name, setup, { rowReason = null, outcome = 'refused', ...over } = {}) => {
  put(setup);
  const got = run(over);
  check(`nothing posted: ${name}`, get().posts.length === 0 && (rowReason ? got.length === 1 && got[0].outcome === outcome && rowReason.test(got[0].reason) : got.length === 0), got);
};
nothing('no status on the old head', { old: null });
nothing('FIX on the old head', { old: status({ state: 'failure' }) });
nothing('HOLD on the old head', { old: status({ state: 'pending' }) });
nothing('a PASS for another pull request', { old: status({ description: `PASS T1 pr=8 base=stage@${BASE}` }) });
nothing('a PASS against another branch', { old: status({ description: `PASS T1 pr=7 base=main@${BASE}` }) });
nothing('the text of a small change on the old head: the new head is judged as a whole', { old: status({ description: `small change, no review needed pr=7 base=stage@${BASE}` }) });
nothing('a PASS from somebody else', { old: status({ creator: { login: 'someone', id: 42 } }) });
nothing('a PASS from the Actions token', { old: status({ creator: { login: 'github-actions[bot]', id: 5001 } }) });
nothing('the new head already has a FIX', { statuses: { [clean]: [status({ state: 'failure' })] } });
nothing('more statuses on the new head than one page shows', { statuses: { [clean]: Array.from({ length: 100 }, (_, i) => ({ context: `other/${i}`, state: 'success', description: '', creator: { login: 'x', id: 1 } })) } }, { outcome: 'retry', rowReason: /too many statuses/ });
nothing('a head with one parent', { head: rebased, parents: [stage1] });
nothing('content that was not reviewed', { head: extraFile }, { rowReason: /more than the clean merge/ });
nothing('GitHub names other parents than the commit has', { head: swapped }, { rowReason: /first parent/ });
nothing('it is a heavier tier now', { old: status({ description: `PASS T2 pr=7 base=stage@${BASE}` }) }, { rowReason: /reviewed as T2, but is T1 now/ });
nothing('the PASS names no tier', { old: status({ description: `PASS pr=7 base=stage@${BASE}` }) }, { rowReason: /names no tier/ });
nothing('it changes ci.yml', {}, { tierOf: tierOf({ files: [{ path: '.github/workflows/ci.yml' }] }), rowReason: /changes \.github\/workflows\/ci\.yml/ });
nothing('it targets another branch by now', { pr: { base: 'main' } }, { rowReason: /changed while it was read/ });
nothing('it was closed', { pr: { state: 'closed' } }, { rowReason: /changed while it was read/ });
nothing('a push before the tier was computed', {}, { tierOf: tierOf({ headSha: extraFile }), rowReason: /while its tier was computed/ });
nothing('a push right before the post', { pr: { headSeq: [clean, extraFile] } }, { rowReason: /right before the post/ });
nothing('the base moved right before the post', { pr: { baseSeq: [BASE, 'd'.repeat(40)] } }, { rowReason: /right before the post/ });
nothing('the approval was withdrawn meanwhile', {}, { rowReason: /right before the post/, tierOf: (r, n) => {
  const st = get();
  st.statuses[approved].unshift(status({ state: 'failure' }));
  fs.writeFileSync(stateFile, JSON.stringify(st));
  return tierOf()(r, n);
} });
nothing('git or the network fails', {}, { url: `${url}-gone`, outcome: 'retry', rowReason: /git fetch failed/ });
nothing('the tier cannot be computed', {}, { tierOf: () => { throw new Error('no tier'); }, outcome: 'retry', rowReason: /no tier/ });
let t = 0;
nothing('no time left in the run', {}, { now: () => (t += PROOF_WINDOW_MS + 1), outcome: 'retry', rowReason: /no time left/ });
put();
check('a failed listing throws', (() => { try { mergedHeads('o/r', { ...env, STUB_FAIL: 'graphql' }); } catch (e) { return /cannot list the open pull requests/.test(e.message); } return false; })());

// --- in the reporter: the queue is judged first, and nothing that goes wrong here fails the run
const report = (over) => reportOnce({ repo: 'o/r', env: env0, cfg, ...over });
put();
check('the reporter carries nothing without a folder for it', report({}).carries.length === 0 && get().posts.length === 0);
let seen = null;
const res = report({ carryDir: dir, carry: (o) => { seen = o; return [{ number: 7, head: clean, from: approved, outcome: 'retry', reason: `token ${TOKEN}` }]; } });
check('the reporter hands over the app token, the folder and the trusted posters, and masks a token in a reason', seen.env.GH_TOKEN === TOKEN && seen.dir === dir && seen.posters.has('5001') && res.failed === false && !JSON.stringify(res).includes(TOKEN), res);
check('a carry that throws is a row, not a failed run', (() => { const r = report({ carryDir: dir, carry: () => { throw new Error('boom'); } }); return r.failed === false && r.carries[0].outcome === 'retry' && r.carries[0].reason === 'boom'; })());

console.log(`council-carry selftest: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
