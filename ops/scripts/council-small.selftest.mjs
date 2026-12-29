#!/usr/bin/env node
// Self-test for council-small.mjs: which pull requests get the status of a small change. gh is the stub over a JSON state file
// (fixtures/council-gh-stub.mjs); the first case computes the needed review for real, the others hand it in.
//
//   node ops/scripts/council-small.selftest.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { reportOnce, writeLastRun } from './council-queue-reporter.mjs';
import { NEEDED_CHECKS, smallOnce } from './council-small.mjs';
import { carryOnce } from './council-carry.mjs';
import { attestPr } from './lib/council-pass.mjs';
import { appEnv, councilConfig, smallChangeText, trustedPosters } from './lib/council.mjs';
import { BASE, world } from './fixtures/council-pr-world.mjs';

// The caller's own DODD_* switches (a port, a workspace, a job) must not steer what is tested here.
for (const k of Object.keys(process.env)) if (k.startsWith('DODD_') && !k.startsWith('DODD_SELFTEST_')) delete process.env[k];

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
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'council-small-selftest-'));
process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 }));

const TOKEN = 'ghs_selftesttoken0123456789';
const tokenScript = path.join(tmp, 'token.mjs');
fs.writeFileSync(tokenScript, `process.stdout.write('${TOKEN}\\n');`);
const stateFile = path.join(tmp, 'state.json');
const env0 = { ...process.env, DODD_GH_BIN: path.join(HERE, 'fixtures', 'council-gh-stub.mjs'), STUB_STATE: stateFile, STUB_EXPECTS: TOKEN, DODD_COUNCIL_APP_ID: '9001', DODD_COUNCIL_APP_BOT_ID: '5001', DODD_COUNCIL_APP_BOT: 'council-app[bot]', DODD_COUNCIL_APP_TOKEN_CMD: JSON.stringify([process.execPath, tokenScript]) };
for (const k of ['GH_TOKEN', 'GITHUB_TOKEN', 'DODD_GH_ACCOUNTS', 'STUB_FAIL', 'DODD_MODULE_CONFIG', 'DODD_COUNCIL_REPO', 'DODD_COUNCIL_AUTHOR_APP_ID', 'DODD_COUNCIL_SMALL_CHANGES', 'STUB_CREATOR', 'STUB_CREATOR_ID']) delete env0[k];
const cfg = councilConfig(env0);
const env = appEnv(env0, cfg);
const HEAD = 'a'.repeat(40);
const OTHER = 'd'.repeat(40);
const TEXT = `small change, no review needed pr=7 base=stage@${BASE}`;
const verdict = (over = {}) => ({ context: 'dodd/council', state: 'failure', description: `FIX pr=7 base=stage@${BASE}`, creator: { login: 'council-app[bot]', id: 5001 }, ...over });

check('the checks that must have succeeded by name', NEEDED_CHECKS.join() === 'ci-summary,leak-scan,pr-text', NEEDED_CHECKS);
let id = 0;
const run = (name, over = {}) => ({ id: ++id, name, head_sha: HEAD, status: 'completed', conclusion: 'success', app: { id: 15368 }, ...over });
const green = () => [...NEEDED_CHECKS.map((n) => run(n)), run('checks-dashboard', { conclusion: 'skipped' })];
const open = (over = {}) => ({ number: 7, head: HEAD, isDraft: false, isCrossRepository: false, updatedAt: '2026-12-23T00:00:00Z', baseRefOid: BASE, ...over });
const w = world({ head: HEAD, files: [{ filename: 'docs/a.md', status: 'modified', changes: 2, patch: '@@ -1,2 +1,2 @@\n line\n-old words\n+new words' }], packTier: 'T3' });
const CHECKS = `repos/o/r/commits/${HEAD}/check-runs?per_page=100`;
let cache = 0;
let dir;
const put = ({ checks = green(), total = checks.length, prs = [open()], pr = {}, statuses = {}, canned = {}, ...st } = {}) => {
  dir = path.join(tmp, `cache-${++cache}`);
  fs.mkdirSync(dir);
  fs.writeFileSync(stateFile, JSON.stringify({ posts: [], queue: null, statuses, openPrs: prs, prs: { 7: { ...w.pr, ...pr } }, canned: { ...w.canned, [CHECKS]: { total_count: total, check_runs: checks }, ...canned }, ...st }));
};
const get = () => JSON.parse(fs.readFileSync(stateFile, 'utf8'));
const change = (f) => { const st = get(); f(st); fs.writeFileSync(stateFile, JSON.stringify(st)); };
const cleanScan = ({ repo, pr, head }) => ({ verdict: 'clean', repo, pr, head, base: { sha: BASE }, findings: [] });
const tier = (over = {}) => () => ({ tier: 'T3', review: 'none', reasons: ['a small change'], headSha: HEAD, baseSha: BASE, files: [], ci: {}, ...over });
const once = (over = {}) => smallOnce({ repo: 'o/r', env, cfg, dir, tierOf: tier(), scan: cleanScan, attest: () => ({ ok: true }), holdsHead: () => false, ...over });

// --- a small change, from the listing to the status
put();
let rows = smallOnce({ repo: 'o/r', env, cfg, dir, scan: cleanScan, holdsHead: () => false });
let posts = get().posts;
check('a small change: exactly the agreed text is posted on its head, as the council app', rows.length === 1 && rows[0].outcome === 'approved' && posts.length === 1 && posts[0].sha === HEAD && posts[0].state === 'success' && posts[0].context === 'dodd/council' && posts[0].description === TEXT && TEXT === smallChangeText(7, BASE) && posts[0].token === true, { rows, posts });
check('the text never says PASS', !/pass/i.test(TEXT));
put();
rows = once({ dryRun: true });
check('a dry run posts nothing and remembers nothing', rows[0]?.outcome === 'would-approve' && get().posts.length === 0 && fs.readdirSync(dir).length === 0, rows);

// --- everything else posts nothing
const nothing = (name, setup, { reason = null, outcome = 'waiting', ...over } = {}) => {
  put(setup);
  const got = once(over);
  check(`nothing posted: ${name}`, get().posts.length === 0 && (reason ? got.length === 1 && got[0].outcome === outcome && reason.test(got[0].reason) : got.length === 0), got);
};
nothing('a draft', { prs: [open({ isDraft: true })] });
nothing('a pull request from a fork', { prs: [open({ isCrossRepository: true })] });
nothing('GitHub does not say whether it is a fork', { prs: [open({ isCrossRepository: null })] });
nothing('it has a council status already', { prs: [open({ status: { context: { state: 'FAILURE' } } })] });
nothing('it needs one review', {}, { tierOf: tier({ review: 'one', reasons: ['161 changed lines'] }), outcome: 'review', reason: /161 changed lines/ });
nothing('it needs a full review', {}, { tierOf: tier({ review: 'full', reasons: ['T1'] }), outcome: 'review', reason: /T1/ });
nothing('the tool names no review', {}, { tierOf: tier({ review: null, reasons: ['unknown'] }), outcome: 'review', reason: /unknown/ });
nothing('the needed review cannot be computed', {}, { tierOf: () => { throw new Error('no answer'); }, outcome: 'retry', reason: /no answer/ });
for (const name of NEEDED_CHECKS) {
  nothing(`${name} is missing`, { checks: green().filter((c) => c.name !== name) }, { reason: new RegExp(`${name} did not succeed`) });
  nothing(`${name} was skipped`, { checks: green().map((c) => (c.name === name ? { ...c, conclusion: 'skipped' } : c)) }, { reason: new RegExp(`${name} did not succeed`) });
  nothing(`${name} came from another app`, { checks: green().map((c) => (c.name === name ? { ...c, app: { id: 1 } } : c)) }, { reason: new RegExp(`${name} did not succeed`) });
}
nothing('a needed check is red', { checks: [...green(), run('ci-summary', { conclusion: 'failure' })] }, { reason: /ci-summary is failure/ });
nothing('another check is red', { checks: [...green(), run('CodeQL', { conclusion: 'failure', app: { id: 9 } })] }, { reason: /CodeQL is failure/ });
nothing('a check is still running', { checks: [...green(), run('checks-dashboard', { status: 'in_progress', conclusion: null })] }, { reason: /checks-dashboard is in_progress/ });
nothing('a list of checks that is not complete', { total: 101 }, { outcome: 'retry', reason: /every check/ });
nothing('the checks cannot be read', { canned: { [CHECKS]: { fail: 'HTTP 502: bad gateway' } } }, { outcome: 'retry', reason: /502/ });
put({ checks: [run('leak-scan', { conclusion: 'failure' }), ...green()] });
check('a red check that was run again and succeeded counts as green', once()[0]?.outcome === 'approved');
nothing('a heavy job that did not run', {}, { attest: () => ({ ok: false, why: 'checks-scripts was skipped' }), reason: /checks-scripts was skipped/ });
nothing('a content check that found something', {}, { scan: (o) => ({ ...cleanScan(o), verdict: 'found', findings: [{}] }), reason: /content check/ });
nothing('a content check of another head', {}, { scan: (o) => ({ ...cleanScan(o), head: OTHER }), reason: /content check/ });
nothing('a content check against another base', {}, { scan: (o) => ({ ...cleanScan(o), base: { sha: OTHER } }), reason: /content check/ });
nothing('a content check that broke', {}, { scan: () => { throw new Error('scan broke'); }, outcome: 'retry', reason: /scan broke/ });
nothing('this checkout holds the head', {}, { holdsHead: () => true, reason: /installed core/ });
nothing('the review was computed for another head', {}, { tierOf: tier({ headSha: OTHER }), reason: /another head/ });
nothing('a push meanwhile', { pr: { head: OTHER } }, { reason: /it changed/ });
nothing('the base moved meanwhile', { pr: { baseSha: OTHER } }, { reason: /it changed/ });
nothing('it was closed meanwhile', { pr: { state: 'closed' } }, { reason: /it changed/ });
nothing('it goes into another branch now', { pr: { base: 'main' } }, { reason: /it changed/ });
for (const [state, word] of [['failure', 'FIX'], ['pending', 'HOLD'], ['success', 'PASS']]) nothing(`a ${word} came meanwhile`, { statuses: { [HEAD]: [verdict({ state, description: `${word} pr=7 base=stage@${BASE}` })] } }, { reason: /got a verdict/ });
nothing('no time left in the run', {}, { until: -1 });
put();
rows = once({ env: { ...env, STUB_CREATOR: 'someone', STUB_CREATOR_ID: '42' } });
check('a status that was not created by the council app is not reported as an approval', rows[0]?.outcome === 'retry' && /not the council app's/.test(rows[0].reason), rows);
put();
check('a listing that fails throws', (() => { try { once({ env: { ...env, STUB_FAIL: 'graphql' } }); } catch (e) { return /cannot list the open pull requests/.test(e.message); } return false; })());

// --- one pull request that fails does not stop the next one
put({ prs: [open({ number: 6, head: OTHER }), open()] });
rows = once();
check('a pull request that fails does not keep the next one waiting', rows.length === 2 && rows[0].outcome === 'retry' && rows[1].outcome === 'approved', rows);

// --- the job runs every minute: an answer is remembered until the pull request changes
{
  let asked = 0;
  let clock = 0;
  const ask = (review) => once({ now: () => clock, tierOf: (...a) => { asked++; return tier({ review })(...a); } });
  put();
  ask('one');
  clock += 24 * 3600_000;
  check('a pull request that needs a review is not asked about again', ask('none').length === 0 && asked === 1 && get().posts.length === 0);
  change((st) => { st.openPrs[0].updatedAt = '2026-12-23T01:00:00Z'; });
  check('until it changes', ask('none')[0]?.outcome === 'approved' && asked === 2);
  put({ checks: [...green(), run('checks', { status: 'queued', conclusion: null })] });
  asked = 0;
  ask('none');
  check('checks that are not green: the review is not computed', asked === 0 && ask('none').length === 0);
  change((st) => { st.canned[CHECKS] = { total_count: 3, check_runs: green().slice(0, 3) }; });
  clock += 3 * 60_000;
  check('and they are read again soon', ask('none')[0]?.outcome === 'approved');
  put();
  fs.writeFileSync(path.join(dir, 'small-changes.json'), '{ broken');
  check('a damaged memory is no answer', ask('none')[0]?.outcome === 'approved');
}

// --- a run that is ended in the middle: what it did is kept, and the next run goes on behind it
{
  const memory = () => JSON.parse(fs.readFileSync(path.join(dir, 'small-changes.json'), 'utf8'));
  put({ prs: [open({ number: 6 }), open()], checks: green() });
  fs.writeFileSync(path.join(dir, 'small-changes.json'), JSON.stringify({ 99: { key: 'closed', again: null } }));
  let during = null;
  once({ now: () => 5, tierOf: (repo, number) => { if (number === 7) during = memory(); return tier({ review: 'one' })(); } });
  check('the answer of the first pull request and the start of the second one are saved at once', during[6]?.again === null && during[7]?.again === 5 + 10 * 60_000 && !!during[99], during);
  check('at the end only the open ones are kept', Object.keys(memory()).join() === '6,7' && memory()[7].again === null, memory());
}

// --- the merge queue and a carried PASS ask for the level alone: nothing is read for the review
{
  const old = verdict({ state: 'success', description: `PASS T3 scores 9 pr=7 base=stage@${BASE}` });
  const extra = () => get().calls.filter((c) => c === 'history' || c.includes('review-rule')).length;
  const files = () => get().calls.filter((c) => c.includes('/pulls/7/files')).length;
  put();
  const a = attestPr({ repo: 'o/r', number: 7, head: HEAD, baseSha: BASE, env });
  check('the merge queue reads nothing for the review', a.ok === true && files() === 1 && extra() === 0, get().calls);
  put({ statuses: { [OTHER]: [old] }, prs: [open({ parents: [OTHER, BASE] })] });
  const carried = carryOnce({ repo: 'o/r', env, cfg, posters: trustedPosters(env0, cfg), dir, prove: () => ({ ok: true }) });
  check('a carried PASS reads nothing for the review', carried[0]?.outcome === 'carried' && files() === 1 && extra() === 0, { carried, calls: get().calls });
  put();
  once({ tierOf: undefined });
  check('control: the job for small changes does', get().posts.length === 1 && files() === 2 && extra() === 2, get().calls);
}

// --- in the reporter: off by default, after the queue, and nothing that goes wrong here fails the run
const report = (over = {}, on = true) => reportOnce({ repo: 'o/r', env: env0, cfg: { ...cfg, smallChanges: on }, carryDir: path.join(dir, 'repo.git'), carry: () => [], ...over });
put();
let called = 0;
check('switched off (the default): nothing is asked or posted', cfg.smallChanges === false && report({ small: () => { called++; return []; } }, false).small.length === 0 && called === 0 && get().posts.length === 0);
check('without a folder nothing is asked either', report({ carryDir: null, small: () => { called++; return []; } }).small.length === 0 && called === 0);
let seen = null;
let res = report({ now: () => 1000, small: (o) => { seen = o; return [{ number: 7, head: HEAD, outcome: 'retry', reason: `token ${TOKEN}` }]; } });
check('switched on: it gets the app token, the folder and an end, and a token in a reason is masked', seen.env.GH_TOKEN === TOKEN && seen.dir === dir && seen.until === 31_000 && res.failed === false && !JSON.stringify(res).includes(TOKEN), res);
res = report({ small: () => { throw new Error('boom'); } });
check('an error is a row, not a failed run', res.failed === false && res.small[0].outcome === 'retry' && res.small[0].reason === 'boom');
const root = path.join(tmp, 'ws');
check('the run record holds the rows', JSON.parse(fs.readFileSync(writeLastRun(root, 'o/r', res), 'utf8')).small[0].reason === 'boom');

console.log(`council-small selftest: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
