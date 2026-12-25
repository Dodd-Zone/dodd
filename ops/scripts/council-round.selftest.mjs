#!/usr/bin/env node
// Self-test for council-round.mjs and the reporter's memory: how often gh is started, what makes the reporter judge again, and that an
// answer that is not complete posts and remembers nothing. gh is the stub over a JSON state file (fixtures/council-gh-stub.mjs).
//
//   node ops/scripts/council-round.selftest.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { carryOnce } from './council-carry.mjs';
import { judgeGroup } from './council-gate.mjs';
import { RUN_MS, reportOnce, writeLastRun } from './council-queue-reporter.mjs';
import { codeVersion, levelWith, openMemory, readRound } from './council-round.mjs';
import { appEnv, baseCovered, councilConfig, councilStatusOf, prNow } from './lib/council.mjs';
import { attestPr, computeLevel } from './lib/council-pass.mjs';
import { endBy, runGh, waitAtMost } from './lib/gh.mjs';
import { world as prWorld } from './fixtures/council-pr-world.mjs';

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
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'council-round-selftest-'));
process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 }));

const REPO = 'o/r';
const TOKEN = 'ghs_selftesttoken0123456789';
const tokenScript = path.join(tmp, 'token.mjs');
fs.writeFileSync(tokenScript, `process.stdout.write('${TOKEN}\\n');`);
const stateFile = path.join(tmp, 'state.json');
const logFile = path.join(tmp, 'calls.log');
const base = { ...process.env, DODD_GH_BIN: path.join(HERE, 'fixtures', 'council-gh-stub.mjs'), STUB_STATE: stateFile, STUB_LOG: logFile, STUB_EXPECTS: TOKEN, STUB_USERS_NEED_APP: '1', DODD_COUNCIL_APP_ID: '9001', DODD_COUNCIL_APP_BOT_ID: '5001', DODD_COUNCIL_APP_BOT: 'council-app[bot]', DODD_COUNCIL_APP_TOKEN_CMD: JSON.stringify([process.execPath, tokenScript]) };
for (const k of ['GH_TOKEN', 'GITHUB_TOKEN', 'DODD_GH_ACCOUNTS', 'STUB_FAIL', 'DODD_MODULE_CONFIG', 'DODD_COUNCIL_REPO', 'DODD_COUNCIL_AUTHOR_APP_ID', 'DODD_WORKSPACE_ROOT', 'DODD_REVIEW_TIER_FLOOR', 'STUB_CREATOR', 'STUB_CREATOR_ID']) delete base[k];
const cfg = councilConfig(base);
const get = () => JSON.parse(fs.readFileSync(stateFile, 'utf8'));
const put = (st) => fs.writeFileSync(stateFile, JSON.stringify(st));
const change = (act) => { const st = get(); act(st); put(st); };
/** Run <act> and return its result with the gh calls it started. */
const counted = (act) => {
  fs.writeFileSync(logFile, '');
  const res = act();
  return { res, calls: fs.readFileSync(logFile, 'utf8').split('\n').filter(Boolean) };
};

// --- a queue of three groups with one pull request each, stacked as GitHub builds them; every CI group is needed, so the CI is attested
const hex = (n) => n.toString(16).padStart(40, '0');
const B = 'b'.repeat(40);
const TIP = 'e'.repeat(40);
const APP = { login: 'council-app[bot]', id: 5001 };
const pass = (n, over = {}) => ({ context: 'dodd/council', state: 'success', description: `PASS T1 pr=${n} base=stage@${B}`, creator: APP, ...over });
const group = (n) => hex(0xa000 + n);
const world = (count = 3) => {
  const numbers = Array.from({ length: count }, (_, i) => 11 + i);
  const st = { posts: [], statuses: {}, prs: {}, canned: {}, commits: [], queue: [], refs: { 'heads/stage': TIP }, openPrs: [] };
  numbers.forEach((n, i) => {
    const w = prWorld({ number: n, head: hex(n) });
    st.prs[n] = w.pr;
    Object.assign(st.canned, w.canned);
    st.statuses[hex(n)] = [pass(n)];
    const below = i ? group(n - 1) : B;
    st.commits.push({ sha: group(n), parents: [below, hex(n)], subject: `Merge pull request #${n} from o/x` });
    st.queue.push({ state: 'AWAITING_CHECKS', baseCommit: { oid: below }, headCommit: { oid: group(n), committedDate: '2026-12-10T00:00:00Z' }, pullRequest: { number: n } });
  });
  return st;
};
let judged = [];
const judge = (a) => { judged.push(a.expected.join()); return judgeGroup({ ...a, attest: () => ({ ok: true, why: '' }) }); };
const carryDir = path.join(tmp, 'cache', 'repo.git');
const report = (over = {}) => { judged = []; return counted(() => reportOnce({ repo: REPO, env: base, cfg, carryDir, judge, ...over })); };
const memoryFile = path.join(tmp, 'queue-memory.json');
const warnings = [];
const open = (over = {}) => openMemory({ file: memoryFile, owner: 'us', warn: (m) => warnings.push(m), ...over });
const posts = () => get().posts;

// --- the number of calls
put(world());
let r = report({ judge: judgeGroup, memory: open() });
check('the first run judges and posts every group', r.res.groups.every((g) => g.outcome === 'posted' && g.state === 'success') && posts().length === 3, r.res);
r = report({ judge: judgeGroup, memory: open() });
check('a run in which nothing changed starts gh once, and says "unchanged success" as before', r.calls.join() === 'graphql' && r.res.failed === false && r.res.groups.length === 3 && r.res.groups.every((g) => g.outcome === 'unchanged' && g.state === 'success' && /council PASS on #1[123]$/.test(g.description)) && posts().length === 3, r);
const asked = report({ judge: judgeGroup }).res.groups;
check('it says exactly what a run without a memory says', JSON.stringify(asked) === JSON.stringify(r.res.groups), { asked, known: r.res.groups });
change((st) => { st.statuses[hex(12)].unshift(pass(12, { state: 'failure' })); });
r = report({ judge: judgeGroup, memory: open() });
check('a changed group is read fresh before the post: the pull request, its approval and the status of the group', r.res.groups.map((g) => g.outcome).join() === 'unchanged,posted,unchanged' && [`repos/${REPO}/pulls/12`, `repos/${REPO}/commits/${hex(12)}/statuses`, `repos/${REPO}/commits/${group(12)}/statuses`].every((c) => r.calls.some((x) => x.startsWith(c))) && !r.calls.some((c) => /pulls\/1[13]/.test(c)), r);
change((st) => { st.statuses[hex(12)].shift(); st.statuses[group(12)] = []; });
r = report({ judge: judgeGroup, memory: open() });
check('before a success is posted the CI is read again, while the known level is not worked out again', r.res.groups[1].outcome === 'posted' && r.res.groups[1].state === 'success' && r.calls.some((c) => c.includes('/actions/runs?head_sha=')) && r.calls.some((c) => /\/jobs/.test(c)) && !r.calls.some((c) => /git\/trees|pulls\/12\/files/.test(c)), r);
fs.rmSync(memoryFile);
put(world(8));
report({ memory: open() });
r = report({ memory: open() });
check('eight groups cost the same one call', r.calls.length === 1 && judged.length === 0 && r.res.groups.length === 8, r.calls);

// --- the key of a group: change one thing, and this group is judged again (and no other)
put(world());
fs.rmSync(memoryFile);
report({ memory: open() });
const warm = { state: get(), memory: fs.readFileSync(memoryFile) };
const again = () => { put(warm.state); fs.writeFileSync(memoryFile, warm.memory); };
const newRun = (over = {}) => [{ databaseId: 1, status: 'COMPLETED', conclusion: 'SUCCESS', updatedAt: '2026-12-10T00:00:00Z', ...over }];
const rejudged = (name, act, want = '12') => {
  again();
  change(act);
  r = report({ memory: open() });
  check(`judged again: ${name}`, judged.join('|') === want, { judged, groups: r.res.groups });
};
rejudged('nothing changed (the check itself: no group)', () => {}, '');
rejudged('another group commit', (st) => { st.queue[1].headCommit.oid = 'c'.repeat(40); });
rejudged('another base commit', (st) => { st.queue[1].baseCommit.oid = B; });
rejudged('another list of pull requests', (st) => { st.queue.push({ ...st.queue[1], pullRequest: { number: 13 } }); }, '12,13');
rejudged('the pull request was closed', (st) => { st.prs[12].state = 'closed'; });
rejudged('the pull request has another head', (st) => { st.prs[12].head = hex(99); st.statuses[hex(99)] = [pass(12)]; });
rejudged('the pull request goes into another branch', (st) => { st.prs[12].base = 'main'; });
rejudged('the pull request has another base commit', (st) => { st.prs[12].baseSha = 'd'.repeat(40); });
rejudged('the pull request was moved to another branch and back', (st) => { st.prs[12].moves = 2; });
rejudged('the state of the approval', (st) => { st.statuses[hex(12)][0].state = 'pending'; });
rejudged('the text of the approval', (st) => { st.statuses[hex(12)][0].description = `PASS T2 pr=12 base=stage@${B}`; });
rejudged('the creator of the approval', (st) => { st.statuses[hex(12)][0].creator = { login: 'council-app[bot]', id: 5002 }; });
rejudged('the approval is gone', (st) => { st.statuses[hex(12)] = []; });
rejudged('the CI of the head runs again', (st) => { st.suites = { [hex(12)]: newRun({ status: 'IN_PROGRESS', conclusion: null }) }; });
rejudged('the CI of the head ended again with the same result', (st) => { st.suites = { [hex(12)]: newRun({ updatedAt: '2026-12-11T00:00:00Z' }) }; });
rejudged('one more CI run on the head', (st) => { st.suites = { [hex(12)]: [...newRun(), ...newRun({ databaseId: 2 })] }; });
rejudged('the status on the group is gone', (st) => { st.statuses[group(12)] = []; });
rejudged('the status on the group has another state', (st) => { st.statuses[group(12)][0].state = 'failure'; });
rejudged('the status on the group has another text', (st) => { st.statuses[group(12)][0].description = 'merge group: something else'; });
rejudged('the status on the group is from somebody else', (st) => { st.statuses[group(12)][0].creator = { login: 'council-app[bot]', id: 5002 }; });
for (const [name, act] of [["GitHub's list of commits is behind the head", (st) => { st.prs[12].lastCommit = hex(98); }], ["GitHub's list of commits is empty", (st) => { st.set = { 'mergeQueue.entries.nodes.1.pullRequest.commits.nodes': [] }; }], ['more CI runs than the answer lists', (st) => { st.set = { 'mergeQueue.entries.nodes.1.pullRequest.commits.nodes.0.commit.checkSuites.totalCount': 40 }; }]]) {
  rejudged(name, act);
  r = report({ memory: open() });
  check(`... and in every run, since it is not certain: ${name}`, judged.join('|') === '12', judged);
}

// --- a withdrawn approval turns the posted success into a failure in the next run
for (const [name, act] of [
  ['FIX', (st) => st.statuses[hex(12)].unshift(pass(12, { state: 'failure' }))], ['HOLD', (st) => st.statuses[hex(12)].unshift(pass(12, { state: 'pending' }))],
  ['a push', (st) => { st.prs[12].head = hex(99); }], ['a closed pull request', (st) => { st.prs[12].state = 'closed'; }],
]) {
  again();
  change(act);
  r = report({ memory: open() });
  check(`withdrawn by ${name}: the failure is posted in the next run`, r.res.groups[1].outcome === 'posted' && r.res.groups[1].state === 'failure' && posts().at(-1).sha === group(12) && posts().at(-1).state === 'failure', r.res);
}
again();
change((st) => { st.prs[12].base = 'main'; st.prs[12].moves = 1; st.canned[`repos/${REPO}/issues/12/timeline?per_page=100&page=1`] = [{ event: 'base_ref_changed', created_at: '2026-12-20T00:00:00Z' }]; });
r = report({ judge: judgeGroup, memory: open() });
check('withdrawn by another base branch: the failure is posted in the next run', r.res.groups[1].outcome === 'posted' && r.res.groups[1].state === 'failure' && /not attested/.test(r.res.groups[1].description), r.res);

// --- what is not remembered
const twice = (name, st, over = {}) => {
  fs.rmSync(memoryFile, { force: true });
  put(st);
  report({ memory: open(), ...over });
  const first = judged.length;
  report({ memory: open(), ...over });
  check(`not remembered: ${name}`, first === 1 && judged.length === 1, { first, judged });
};
const real = { judge: (a) => { judged.push(a.expected.join()); return judgeGroup(a); } };
const oneWith = (jobs, runs) => { const st = world(1); Object.assign(st.canned, prWorld({ number: 11, head: hex(11), jobs, runs }).canned); return st; };
twice('a failed CI', oneWith({ 'checks-scripts': 'failure' }), real);
twice('an unfinished CI', oneWith({}, [{ status: 'in_progress' }]), real);
{
  const st = world(1);
  delete st.prs[11];
  twice('a pull request that cannot be read (404)', st);
}
{
  // The listing still shows the FIX, the judge already reads the new PASS: remembered for the FIX, the same FIX would later count as a PASS.
  const st = world(1);
  st.set = { 'mergeQueue.entries.nodes.0.pullRequest.commits.nodes.0.commit.status.context.state': 'FAILURE' };
  twice('a verdict from other facts than the listing has', st);
  check('... although it was a success', posts().length === 1 && posts()[0].state === 'success', posts());
}
{
  fs.rmSync(memoryFile, { force: true });
  const st = world(1);
  st.statuses[hex(11)] = [pass(11, { state: 'failure' })];
  put(st);
  report({ memory: open() });
  r = report({ memory: open() });
  check('a failure for a reason that stays is remembered too', r.calls.length === 1 && r.res.groups[0].outcome === 'unchanged' && r.res.groups[0].state === 'failure', r);
  change((s) => { s.statuses[hex(11)].unshift(pass(11)); });
  report({ memory: open() });
  r = report({ memory: open() });
  check('a failure is not turned into a success, and that is remembered as "decided"', r.calls.length === 1 && r.res.groups[0].outcome === 'decided' && posts().length === 1, r);
}

// --- an answer that is not complete: nothing is posted and the memory stays as it is
const Q = 'mergeQueue.entries';
const N = `${Q}.nodes.1`;
const C = `${N}.pullRequest.commits.nodes.0.commit`;
const P = 'pullRequests';
const M = `${P}.nodes.0.commits.nodes.0.commit`;
const stopped = (name, act, env = {}) => {
  again();
  change((st) => {
    st.statuses[hex(11)][0].state = 'failure'; // there would be something to post
    st.openPrs = [{ number: 20, head: hex(20), parents: [hex(21), hex(22)] }];
    st.statuses[hex(20)] = [pass(20)];
    st.statuses[hex(21)] = [pass(20)];
    act(st);
  });
  let said = '';
  const before = posts().length;
  try { report({ memory: open(), env: { ...base, ...env } }); } catch (e) { said = e.message; }
  check(`not complete: ${name}`, /^cannot list the merge queue: /.test(said) && judged.length === 0 && posts().length === before && fs.readFileSync(memoryFile).equals(warm.memory), said);
};
for (const field of ['ref', 'mergeQueue', Q, `${Q}.nodes`, `${Q}.pageInfo`, `${Q}.pageInfo.hasNextPage`, `${Q}.totalCount`, `${N}.baseCommit`, `${N}.headCommit`, `${N}.headCommit.status`, `${N}.pullRequest`,
  ...['number', 'state', 'headRefOid', 'baseRefName', 'baseRefOid', 'timelineItems', 'commits'].map((f) => `${N}.pullRequest.${f}`),
  ...['oid', 'status', 'status.context', 'status.context.state', 'status.context.description', 'status.context.creator', 'checkSuites', 'checkSuites.totalCount', 'checkSuites.nodes.0.updatedAt', 'checkSuites.nodes.0.status', 'checkSuites.nodes.0.conclusion'].map((f) => `${C}.${f}`),
  P, `${P}.nodes`, `${P}.pageInfo`, `${P}.totalCount`, ...['number', 'headRefOid', 'baseRefOid', 'commits', 'commits.nodes'].map((f) => `${P}.nodes.0.${f}`), `${N}.pullRequest.commits.nodes`, C, M, ...['oid', 'status', 'parents', 'parents.nodes.0.status'].map((f) => `${M}.${f}`)]) stopped(`without ${field}`, (st) => { st.drop = [field]; });
stopped('an entry that is null', (st) => { st.set = { [N]: null }; });
stopped('a page that is cut', (st) => { st.set = { [`${Q}.totalCount`]: 4 }; });
stopped('a page of pull requests that is cut', (st) => { st.set = { [`${P}.totalCount`]: 2 }; });
stopped('a next page without a cursor', (st) => { st.set = { [`${Q}.pageInfo`]: { hasNextPage: true, endCursor: null } }; });
stopped('errors beside the data', (st) => { st.errors = [{ message: 'Something went wrong' }]; });
stopped('no repository', (st) => { st.noRepository = true; });
stopped('text that is no JSON', (st) => { st.raw = '{"data":{"repository":'; });
stopped('HTTP 500', () => {}, { STUB_FAIL: 'graphql' });
again();
change((st) => { st.statuses[hex(12)][0].state = 'failure'; });
r = report({ memory: open(), env: { ...base, STUB_FAIL: 'pulls/12' } });
check('a lookup of the judge that fails: retry, nothing posted, and the group is judged again in the next run', r.res.failed === true && r.res.groups[1].outcome === 'retry' && posts().length === 3 && report({ memory: open() }).res.groups[1].state === 'failure', r.res);

again();
change((st) => { st.openPrs = [20, 30].map((n) => ({ number: n, head: hex(n), parents: [hex(n + 1), hex(n + 2)] })); st.set = { [`${P}.nodes.0.commits.nodes`]: [] }; });
r = counted(() => readRound(REPO, appEnv(base, cfg)));
check('an open pull request with an empty list of commits is passed over, and the others and the queue are read', r.res.pulls.map((p) => p.number).join() === '30' && r.res.open.join() === '20,30' && r.res.groups.length === 3, r.res);

// --- pages
put(world());
change((st) => { st.pullPages = [[{ number: 20, head: hex(20), parents: [hex(21), hex(22)] }], [{ number: 30, head: hex(30), parents: [hex(31), hex(32)] }, { number: 31, head: hex(33), parents: [hex(34)] }]]; });
r = counted(() => readRound(REPO, appEnv(base, cfg)));
check('every page of the open pull requests is read, the queue only once', r.calls.length === 2 && r.res.open.join() === '20,30,31' && r.res.pulls.map((p) => p.number).join() === '20,30' && r.res.groups.length === 3 && r.res.tip === TIP, r);

// --- the memory file
const cold = (name, write, over = {}) => {
  again();
  write();
  r = report({ memory: open(over) });
  check(`everything is asked again: ${name}`, judged.length === 3 && r.calls.some((c) => c.startsWith('apps/')) && r.res.groups.every((g) => g.outcome === 'unchanged') && posts().length === 3, { judged, res: r.res });
};
const text = warm.memory.toString();
cold('no memory file', () => fs.rmSync(memoryFile));
cold('an empty file', () => fs.writeFileSync(memoryFile, ''));
cold('a file that was cut', () => fs.writeFileSync(memoryFile, text.slice(0, text.length / 2)));
cold('a changed value in a file that can be read', () => fs.writeFileSync(memoryFile, text.replace('"state": "success"', '"state": "failure"')));
cold('another file', () => fs.writeFileSync(memoryFile, '[1, 2]'));
cold('null', () => fs.writeFileSync(memoryFile, 'null'));
cold('the memory of another configuration, repository or version of the code', () => {}, { owner: 'them' });
cold('a memory that is older than a day', () => {}, { now: () => Date.now() + 25 * 60 * 60_000 });
cold('a memory from the future', () => {}, { now: () => Date.now() - 60 * 60_000 });
check('the memory holds no token', text.includes('"groups"') && !text.includes(TOKEN) && !/ghs_/.test(text));
again();
change((st) => { st.queue.shift(); st.queue[0].baseCommit.oid = group(11); });
report({ memory: open() });
check('what has left the queue is forgotten', Object.keys(JSON.parse(fs.readFileSync(memoryFile, 'utf8')).data.groups).join() === [group(12), group(13)].join());
fs.rmSync(memoryFile);
fs.mkdirSync(path.join(memoryFile, 'x'), { recursive: true });
put(world(1));
warnings.length = 0;
r = report({ memory: open() });
check('a memory that cannot be written stops nothing: the status is posted, and it is said', r.res.groups[0].outcome === 'posted' && r.res.failed === false && warnings.length > 0 && /could not write its memory/.test(warnings[0]) && !fs.readdirSync(tmp).some((f) => f.endsWith('.tmp')), { r, warnings });
fs.rmSync(memoryFile, { recursive: true });

// --- the identity of the app
again();
r = report({ memory: open({ now: () => Date.now() + 61 * 60_000 }) });
check('the identity of the app is looked up again after an hour', r.calls.filter((c) => /^(apps|users)\//.test(c)).length === 2 && judged.length === 0, r.calls);
again();
fs.rmSync(memoryFile);
change((st) => { st.apps = { 'council-app': { id: 1 } }; });
const refused = () => { try { report({ memory: open() }); return ''; } catch (e) { return e.message; } };
check('an identity that is wrong is refused in every run, and nothing is remembered', /has id 1, not the configured/.test(refused()) && /has id 1, not the configured/.test(refused()) && !fs.existsSync(memoryFile));

// --- the level
{
  let computed = 0;
  const memory = openMemory({ owner: 'us' });
  const pull = { head: hex(1), base: 'stage', baseSha: B };
  const level = levelWith(memory, (_r, _n, _e) => { computed++; return { tier: 'T1', headSha: hex(1), baseSha: B, ci: { all: true, groups: [] }, files: [{ path: 'a', from: 'b', tier: 'T1' }] }; });
  const first = level(REPO, 7, {}, pull);
  const known = level(REPO, 7, {}, pull);
  check('the level is worked out once for the same pull request, head, base branch and base commit', computed === 1 && known.tier === first.tier && known.ci.all === true && known.files[0].path === 'a' && known.files[0].from === 'b', known);
  for (const [name, n, over] of [['another pull request', 8, {}], ['another base branch', 7, { base: 'main' }]]) {
    computed = 0;
    level(REPO, n, {}, { ...pull, ...over });
    check(`the level is worked out again: ${name}`, computed === 1);
  }
  for (const [name, over] of [['head', { head: hex(2) }], ['base commit', { baseSha: hex(3) }]]) {
    computed = 0;
    level(REPO, 9, {}, { ...pull, ...over });
    level(REPO, 9, {}, { ...pull, ...over });
    check(`the level is worked out again for another ${name}, and an answer for other commits is not remembered`, computed === 2);
  }
  computed = 0;
  level(REPO, 7, {});
  check('without the pull request nothing is taken from the memory', computed === 1);
  const broken = levelWith(memory, () => { throw new Error('no level'); });
  check('a level that cannot be had throws', (() => { try { broken(REPO, 40, {}, pull); } catch (e) { return e.message === 'no level'; } return false; })());
}
{
  const dir = path.join(tmp, 'code');
  fs.mkdirSync(dir);
  const files = { a: path.join(dir, 'a.mjs'), b: path.join(dir, 'b.mjs') };
  fs.writeFileSync(files.a, "import { b } from './b.mjs';\n// from './gone.mjs'\n");
  fs.writeFileSync(files.b, 'export const b = 1;\n');
  const one = codeVersion([files.a]);
  const same = codeVersion([files.a]);
  fs.writeFileSync(files.b, 'export const b = 2;\n');
  check('the version of the code changes with every file it imports', one === same && codeVersion([files.a]) !== one && /^[0-9a-f]{64}$/.test(codeVersion()));
}

// --- a refused carry
{
  const HEAD = hex(0xc1);
  const OLD = hex(0xc2);
  const st = () => ({ posts: [], queue: null, prs: { 7: { state: 'open', head: HEAD } }, statuses: { [OLD]: [pass(7)] }, openPrs: [{ number: 7, head: HEAD, parents: [OLD, hex(0xc3)] }], refs: { 'heads/stage': TIP } });
  let proofs = 0;
  let answer = { ok: false, why: 'the merge commit holds more' };
  const prove = () => { proofs++; if (answer instanceof Error) throw answer; return answer; };
  const level = { tier: 'T1', headSha: HEAD, baseSha: B, files: [] };
  const carry = (o) => carryOnce({ ...o, prove, tierOf: () => level });
  const go = (over = {}) => { proofs = 0; return report({ carry, memory: open(), ...over }); };
  put(st());
  r = go();
  check('a refused carry: proved once', proofs === 1 && r.res.carries[0]?.outcome === 'refused' && r.res.carries[0].reason === 'the merge commit holds more', r.res);
  const first = r.res.carries;
  r = go();
  check('the next run says the same without a proof and starts gh once', proofs === 0 && r.calls.join() === 'graphql' && JSON.stringify(r.res.carries) === JSON.stringify(first), r);
  const kept = fs.readFileSync(memoryFile);
  const asksAgain = (name, act, over = {}) => {
    put(st());
    fs.writeFileSync(memoryFile, kept);
    change(act);
    go(over);
    check(`a refused carry is proved again: ${name}`, proofs === 1, proofs);
  };
  asksAgain('stage has moved', (s) => { s.refs['heads/stage'] = hex(5); });
  asksAgain('another head', (s) => { s.prs[7].head = hex(6); s.openPrs[0].head = hex(6); });
  asksAgain('another first parent', (s) => { s.openPrs[0].parents[0] = hex(8); s.statuses[hex(8)] = [pass(7)]; });
  asksAgain('another base commit', (s) => { s.prs[7].baseSha = hex(9); });
  asksAgain('another text of the approval', (s) => { s.statuses[OLD][0].description = `PASS T2 pr=7 base=stage@${B}`; });
  asksAgain('another configuration or version of the code', () => {}, { memory: open({ owner: 'them' }) });
  const never = (name, act, result, over = {}) => {
    put(st());
    fs.rmSync(memoryFile, { force: true });
    answer = result;
    change(act);
    go(over);
    r = go(over);
    check(`not remembered: ${name}`, r.calls.length > 1 && r.res.carries.length === 1, r);
  };
  never('a proof that failed to run', () => {}, new Error('git fetch failed'));
  never('a pull request that changed while it was read', (s) => { s.prs[7].headSeq = [hex(6)]; }, { ok: true });
  never('an approval that changed after the listing', (s) => { s.set = { 'pullRequests.nodes.0.commits.nodes.0.commit.parents.nodes.0.status.context.description': `PASS T3 pr=7 base=stage@${B}` }; }, { ok: false, why: 'no' });
  never('a tip of stage that is not known', (s) => { s.refs = {}; }, { ok: false, why: 'no' });
  answer = { ok: true };
  for (const [name, act] of [['the head has a status', (s) => { s.statuses[HEAD] = [pass(7, { state: 'failure' })]; }], ['the first parent has no PASS', (s) => { s.statuses[OLD][0].state = 'pending'; }]]) {
    put(st());
    fs.rmSync(memoryFile, { force: true });
    change(act);
    go();
    r = go();
    check(`nothing to carry costs no call of its own: ${name}`, r.calls.join() === 'graphql' && r.res.carries.length === 0 && proofs === 0, r);
  }
  put(st());
  r = go();
  check('a carry that is posted reads the head, its approval and the pull request again right before', r.res.carries[0].outcome === 'carried' && r.calls.filter((c) => c === `repos/${REPO}/pulls/7`).length === 2 && r.calls.filter((c) => c.startsWith(`repos/${REPO}/commits/${OLD}/statuses`)).length === 2, r);
}

// --- a status that GitHub shows late (state.lag: so many reads do not show it)
{
  const LATE = 1_000;
  const NOT_YET = /does not show the posted status \((success|failure)\) yet/;
  const pauses = [];
  const pause = (ms) => pauses.push(ms);
  const late = (lag, over = {}, n = 1) => { put({ ...world(n), lag }); fs.rmSync(memoryFile, { force: true }); pauses.length = 0; return tryReport(over); };
  const tryReport = (over = {}) => { try { return report({ memory: open(), pause, ...over }).res; } catch (e) { return { code: e.code, message: e.message, groups: e.groups }; } };
  const OTHER = { ...base, STUB_CREATOR: 'other-app[bot]', STUB_CREATOR_ID: '777' };
  let res = late(1);
  check('not visible at the first read, then right: posted once, without a stop', res.groups[0].outcome === 'posted' && res.failed === false && posts().length === 1 && pauses.join() === '1000', { res, pauses });
  res = late(LATE);
  check('never visible: an error of this run, no stop', res.code === undefined && res.failed === true && res.groups[0].outcome === 'error' && NOT_YET.test(res.groups[0].description) && posts().length === 1 && pauses.join() === '1000,2000,4000,6000', { res, pauses });
  change((st) => { delete st.lag; for (const s of st.statuses[group(11)]) delete s.hidden; });
  res = tryReport();
  check('... the next run judges the group again, finds the status and posts nothing', judged.length === 1 && res.failed === false && res.groups[0].outcome === 'unchanged' && posts().length === 1, res);
  res = late(LATE);
  res = tryReport();
  check('... and when it is still not there, the next run judges and posts again', judged.length === 1 && posts().length === 2 && res.code === undefined, res);
  res = late(0, { env: OTHER });
  check('another app at once: the run stops for good', res.code === 'wrong-token' && posts().length === 1 && pauses.length === 0 && /created by other-app\[bot\] \(id 777\)/.test(res.message), res);
  res = late(2, { env: OTHER });
  check('another app, visible at a later read: the run stops for good', res.code === 'wrong-token' && posts().length === 1 && pauses.length === 2, { res, pauses });
  late(LATE, { env: OTHER });
  change((st) => { delete st.lag; for (const s of st.statuses[group(11)]) delete s.hidden; });
  res = tryReport({ env: OTHER });
  check('another app, visible only in the next run: that run stops for good, before it posts again', res.code === 'wrong-token' && res.groups[0].outcome === 'error' && posts().length === 1, res);
  // the way back: the token is right again, with the same configuration
  res = tryReport();
  check('... with the right token again, the next run posts', res.code === undefined && res.groups[0].outcome === 'posted' && posts().length === 2 && posts()[1].state === 'success', res);
  late(0, { env: OTHER });
  res = tryReport({ env: OTHER });
  check('a stop at once, and the token is still wrong: the next run stops again', res.code === 'wrong-token' && posts().length === 2, res);
  res = tryReport();
  check('... and with the right token the next run posts', res.code === undefined && res.groups[0].outcome === 'posted' && posts().length === 3, res);
  late(LATE, { env: OTHER, memory: null });
  change((st) => { delete st.lag; for (const s of st.statuses[group(11)]) delete s.hidden; });
  res = tryReport({ env: OTHER, memory: null });
  check('... without a memory it stops too, after its own post', res.code === 'wrong-token' && posts().length === 2, res);
  // the success of before is still shown after the failure was posted: that is not the new status
  put(world(1));
  fs.rmSync(memoryFile, { force: true });
  tryReport();
  change((st) => { st.statuses[hex(11)].unshift(pass(11, { state: 'failure' })); st.lag = LATE; });
  res = tryReport();
  check('an older status of the app does not pass for the new one', res.groups[0].outcome === 'error' && NOT_YET.test(res.groups[0].description) && posts().length === 2, res);
  put({ ...world(1), lag: 1 });
  change((st) => { st.statuses[group(11)] = [{ ...pass(11), id: 5, creator: { login: 'mallory', id: 777 } }]; });
  fs.rmSync(memoryFile, { force: true });
  res = tryReport();
  check("nor does somebody else's older status stop the run", res.groups[0].outcome === 'posted' && res.code === undefined, res);
  const sum = () => pauses.reduce((a, b) => a + b, 0);
  res = late(LATE, {}, 6);
  check('several groups share the time to wait: at most 30 seconds in a run', res.groups.every((g) => g.outcome === 'error') && posts().length === 6 && sum() > 13_000 && sum() <= 30_000, { pauses, res });
  let t = Date.now();
  const start = t;
  const ends = [];
  res = late(LATE, { memory: null, now: () => t, pause: (ms) => { t += ms; ends.push(t - start); }, judge: (a) => { t += 25_000; return judge(a); } }, 6);
  check('no wait ends after the time of the run, and no group is started that could', ends.length > 4 && ends.at(-1) <= RUN_MS && res.groups.length === 6 && posts().length === 2 && res.groups.filter((g) => g.outcome === 'waiting').length === 4, { ends, res });
  // the same few seconds for a carried approval
  put({ posts: [], lag: LATE, queue: null, prs: { 7: { state: 'open', head: hex(0xc1) } }, statuses: { [hex(0xc2)]: [pass(7)] }, openPrs: [{ number: 7, head: hex(0xc1), parents: [hex(0xc2), hex(0xc3)] }], refs: { 'heads/stage': TIP } });
  pauses.length = 0;
  const carried = () => tryReport({ memory: null, carry: (o) => carryOnce({ ...o, pause, prove: () => ({ ok: true }), tierOf: () => ({ tier: 'T1', headSha: hex(0xc1), baseSha: B, files: [] }) }) }).carries[0];
  let row = carried();
  check('a carried approval that is not visible yet: retry, and it says so', row.outcome === 'retry' && /does not show the posted status yet/.test(row.reason) && pauses.join() === '1000,2000,4000', { row, pauses });
  change((st) => { st.lag = 1; st.statuses[hex(0xc1)] = []; });
  row = carried();
  check('a carried approval that is visible at the second read is carried', row.outcome === 'carried', row);
}

// --- the order of a run, and the two-minute limit of the small changes
{
  put(world(1));
  const order = [];
  const start = Date.now();
  let until = 0;
  reportOnce({ repo: REPO, env: base, cfg: { ...cfg, smallChanges: true }, carryDir, now: () => start, memory: openMemory({ owner: 'us' }), judge: (a) => { order.push('queue'); return judge(a); }, carry: () => { order.push('carry'); return []; }, small: (o) => { order.push('small'); until = o.until; return []; } });
  check('the queue first, then the carried approvals, then the small changes, with their time limit', order.join() === 'queue,carry,small' && until === start + 30_000, order);
}

// --- the time of a run, on a made-up clock: only the judge takes time, <slow> per group, or as long as it is allowed to for one that hangs
{
  const MINUTE = 60_000;
  let t = 0;
  const seen = [];
  const last = path.join(tmp, '.dodd', 'cache', 'council-queue-reporter', 'last-run.json');
  const record = () => JSON.parse(fs.readFileSync(last, 'utf8'));
  const outcomes = (res) => res.groups.map((g) => g.outcome).join();
  const statusOn = (n) => (get().statuses[group(n)] ?? [])[0];
  const missing = () => get().queue.map((q) => q.pullRequest.number).filter((n) => !statusOn(n));
  const fresh = (st) => { put(st); fs.rmSync(memoryFile, { force: true }); fs.rmSync(last, { force: true }); t = Date.parse('2026-12-23T00:00:00Z'); };
  /** One run at the next full minute: { res, ms (how long it took), judged, carried (was carrying started?) }. */
  const run = ({ slow = 15_000, hangs = [], attest = () => ({ ok: true, why: '' }), ...over } = {}) => {
    t = Math.ceil((t + 1) / MINUTE) * MINUTE;
    const start = t;
    seen.length = 0;
    let carried = false;
    const res = reportOnce({
      repo: REPO, env: base, cfg, carryDir, now: () => t, pause: (ms) => { t += ms; }, memory: open({ now: () => t }), carry: () => { carried = true; return []; },
      judge: (a) => {
        seen.push(a.expected.join());
        const wait = hangs.includes(a.expected[0]) ? Infinity : slow;
        const ms = waitAtMost(wait);
        t += ms;
        return ms < wait ? { ok: false, retry: true, settled: false, prs: [], summary: 'lookup failed (ETIMEDOUT)' } : judgeGroup({ ...a, attest });
      },
      ...over,
    });
    return { res, ms: t - start, judged: seen.join(), carried };
  };

  // seven new groups, an empty memory and slow answers
  fresh(world(7));
  let one = run();
  check('seven slow groups: the first run does what fits, stops by itself in time and names the others', one.judged === '11,12,13,14,15' && outcomes(one.res) === 'posted,posted,posted,posted,posted,waiting,waiting' && one.ms <= RUN_MS && one.res.groups.slice(5).every((g) => /next one goes on here/.test(g.description)), one);
  check('... that is no failure, and nothing else is started', one.res.failed === false && !one.carried && one.res.carries[0]?.outcome === 'waiting', one.res);
  one = run();
  check('... the second run does the rest and only that, and then carries approvals', one.judged === '16,17' && missing().length === 0 && one.res.failed === false && one.carried && outcomes(one.res) === 'unchanged,unchanged,unchanged,unchanged,unchanged,posted,posted' && posts().length === 7, one);

  // one that hangs, and two that hang: the others get their status, and the runs say that something fails
  for (const hangs of [[11], [11, 12]]) {
    fresh(world(7));
    const runs = Array.from({ length: 5 }, () => run({ hangs }));
    check(`${hangs.length} of seven hang(s): all others have their status after a few runs`, missing().join() === hangs.join() && posts().length === 7 - hangs.length, { missing: missing(), judged: runs.map((x) => x.judged) });
    check('... every run ends in time, and is a failure when one took all the time it may', runs.every((x) => x.ms <= RUN_MS && x.res.failed === x.res.groups.some((g) => g.outcome === 'retry')) && [0, 3, 4].every((i) => runs[i].res.failed), runs.map((x) => [x.ms, x.res.failed, outcomes(x.res)]));
    check('... and in the second run it comes after those that were not reached', runs[0].judged.startsWith('11') && !runs[1].judged.startsWith('11'), runs.map((x) => x.judged));
  }
  // cut off by the end of the run: no failure of the group, and it keeps its place
  fresh(world(5));
  one = run({ slow: 16_500, hangs: [15] });
  check('a group that the end of the run cuts off waits', one.judged === '11,12,13,14,15' && one.res.groups[4].outcome === 'waiting' && one.res.failed === false && one.ms <= RUN_MS, one);
  one = run({ slow: 16_500 });
  check('... and is done by the next run', one.judged === '15' && missing().length === 0, one);

  // a withdrawal behind six new groups
  for (const [name, act, attested] of [
    ['its PASS became a FIX', (st) => { st.statuses[hex(17)].unshift(pass(17, { state: 'failure' })); }],
    ['its PASS is gone', (st) => { st.statuses[hex(17)] = []; }],
    ['its PASS is from somebody else', (st) => { st.statuses[hex(17)][0].creator = { login: 'mallory', id: 777 }; }],
    ['it was closed', (st) => { st.prs[17].state = 'closed'; }],
    ['it goes into another branch', (st) => { st.prs[17].base = 'main'; st.prs[17].moves = 1; st.canned[`repos/${REPO}/issues/17/timeline?per_page=100&page=1`] = [{ event: 'base_ref_changed', created_at: '2026-12-20T00:00:00Z' }]; }, true],
    ['it has another head, with a PASS', (st) => { st.prs[17].head = hex(99); st.statuses[hex(99)] = [pass(17)]; }],
    ['GitHub is still reading its new head', (st) => { st.prs[17].head = hex(99); st.prs[17].lastCommit = hex(17); }],
  ]) {
    const st = world(7);
    st.statuses[group(17)] = [{ context: 'dodd/council', state: 'success', description: 'merge group: council PASS on #17', creator: APP }];
    act(st);
    fresh(st);
    one = run(attested ? { attest: attestPr } : {});
    check(`a withdrawal behind six new groups is posted first: ${name}`, one.judged.startsWith('17,11') && posts()[0].state === 'failure' && statusOn(17).state === 'failure' && one.res.groups.map((g) => g.prs[0]).join() === '11,12,13,14,15,16,17', { one, posts: posts() });
  }
  const st = world(3);
  st.statuses[group(11)] = [{ context: 'dodd/council', state: 'success', description: 'merge group: council PASS on #11', creator: APP }];
  fresh(st);
  check('a success that still holds is looked at after the groups without a status', run().judged === '12,13,11');

  // our success, and the memory gave it for other facts: before the groups without a status
  for (const [name, act, want] of [
    ['its CI runs again', (s) => { s.suites = { [hex(17)]: newRun({ databaseId: 2 }) }; }, '17,11,12,13,14'],
    ['it went into another branch and back', (s) => { s.prs[17].moves = 2; }, '17,11,12,13,14'],
    ['nothing (the check itself: it is not judged)', () => {}, '11,12,13,14,15'],
  ]) {
    fresh(world(7));
    run();
    run();
    change((s) => { for (let n = 11; n < 17; n++) s.statuses[group(n)] = []; act(s); });
    one = run();
    check(`a success behind six groups without a status, and what changed is: ${name}`, one.judged === want, one);
  }

  // six pull requests in one group, each call takes one second
  const six = (more = 0) => {
    const s = world(6 + more);
    for (const q of s.queue.slice(0, 6)) Object.assign(q, { baseCommit: { oid: B }, headCommit: { ...q.headCommit, oid: group(16) } });
    return s;
  };
  const calls = (count, act) => (...args) => {
    for (let i = 0; i < count; i++) {
      const ms = waitAtMost(1_000);
      t += ms;
      if (ms < 1_000) throw new Error('ETIMEDOUT');
    }
    return act(...args);
  };
  const secondEach = { judge: (a) => { seen.push(a.expected.join()); return judgeGroup({ ...a, pr: calls(1, prNow), council: calls(1, councilStatusOf), covered: calls(1, baseCovered), attest: calls(7, () => ({ ok: true, why: '' })) }); } };
  fresh(six());
  one = run(secondEach);
  check('a group of six pull requests, alone, gets its status in one run', one.res.groups.length === 1 && one.res.groups[0].outcome === 'posted' && one.res.groups[0].prs.length === 6 && one.ms >= 60_000 && one.ms <= RUN_MS, one);
  fresh(six(1));
  one = run(secondEach);
  check('... while another group waits, it leaves time for that one', outcomes(one.res) === 'retry,posted' && one.ms <= RUN_MS, one);
  one = run(secondEach);
  check('... and is done in the next run', outcomes(one.res) === 'posted,unchanged' && one.ms <= RUN_MS, one);
  fresh(world(1));
  one = run({ hangs: [11] });
  check('a group that is alone and hangs ends in time, and is a failure at once', one.res.groups[0].outcome === 'retry' && one.res.failed === true && one.ms <= RUN_MS, one);

  // the record before approvals are carried, and the time that carrying needs
  fresh(world(2));
  let shown = null;
  let atCarry = null;
  run({ progress: (done) => { shown = outcomes(done); }, carry: () => { atCarry = shown; return []; } });
  check('when approvals are carried, the record has every group as it ended', atCarry === 'posted,posted', atCarry);
  shown = null;
  run({ progress: (done) => { shown = outcomes(done); } });
  check('... and a run that judged nothing writes only its end', shown === null, shown);
  for (const [slow, want] of [[15_000, true], [15_500, false]]) {
    fresh(world(4));
    one = run({ slow });
    check(`approvals are ${want ? '' : 'not '}carried with ${(RUN_MS - 4 * slow) / 1000} seconds left`, one.carried === want && one.res.failed === false && (one.res.carries[0]?.outcome === 'waiting') === !want, one);
  }
  put({ posts: [], queue: null, prs: { 7: { state: 'open', head: hex(0xc1) } }, statuses: { [hex(0xc2)]: [pass(7)] }, openPrs: [{ number: 7, head: hex(0xc1), parents: [hex(0xc2), hex(0xc3)] }], refs: { 'heads/stage': TIP } });
  for (const [ms, want] of [[39_000, 0], [40_000, 1]]) {
    let proofs = 0;
    endBy(t + ms, () => t);
    const [row] = carryOnce({ repo: REPO, env: appEnv(base, cfg), cfg, posters: new Set(['5001']), dir: carryDir, now: () => t, prove: () => { proofs++; return { ok: false, why: 'no' }; } });
    endBy();
    check(`with ${ms / 1000} seconds left, ${want ? 'the' : 'no'} proof of a carry is started`, proofs === want && row.outcome === (want ? 'refused' : 'retry'), row);
  }

  // a run that is killed: what it did stays, and it doesn't look like one that ended
  const kill = (after) => {
    let n = 0;
    const memory = open({ now: () => t });
    const keep = (kind, ...entry) => { memory.keep(kind, ...entry); if (kind === 'tried' && n++ === after) throw new Error('killed'); };
    try {
      run({ memory: { ...memory, keep }, progress: (done) => writeLastRun(tmp, REPO, done, new Date(t), new Date(t)) });
    } catch (e) {
      if (e.message !== 'killed') throw e;
    }
  };
  fresh(world(4));
  const FIRST = '2026-12-22T23:59:00.000Z';
  writeLastRun(tmp, REPO, { failed: false, groups: [] }, new Date(FIRST));
  kill(2);
  let rec = record();
  check('a cut in the middle leaves a record with what was done, and it shows that the run did not end', outcomes(rec) === 'posted,posted,waiting,waiting' && typeof rec.unfinished === 'string' && rec.at === FIRST && rec.failed === false && rec.error === null && rec.fatal === null, rec);
  one = run();
  check('... and the next run goes on there', one.judged === '14,13' && missing().length === 0 && posts().length === 4, one);
  writeLastRun(tmp, REPO, one.res, new Date(t));
  rec = record();
  check('... whose end is the new time of the record', rec.at === new Date(t).toISOString() && rec.unfinished === null && rec.groups.length === 4, rec);
  fresh(world(4));
  writeLastRun(tmp, REPO, { failed: false }, new Date(FIRST));
  for (let i = 0; i < 4; i++) kill(0);
  check('when every run is cut, the time of the record stays the one of the last run that ended', record().at === FIRST && record().unfinished !== null, record());
  fresh(world(1));
  kill(0);
  const firstRun = record().at;
  kill(0);
  check('... or of the first one, when none ever ended', record().at === firstRun && Date.parse(firstRun) < t, record());
  writeLastRun(tmp, REPO, { failed: true, error: 'boom', fatal: { key: 'k', message: 'stop' } }, new Date(t));
  kill(0);
  check('a run that goes on hides neither the failure of the last one nor its stop', record().failed === true && record().error === 'boom' && record().fatal.key === 'k', record());
  writeLastRun(tmp, REPO, { failed: true, groups: [] }, new Date(t), new Date(t));
  writeLastRun(tmp, REPO, { failed: false, groups: [] }, new Date(t));
  check('... and the end of a good run clears both', record().failed === false && record().error === null && record().fatal === null, record());

  // the runs don't keep up: before any group is started the time is over, in every run
  fresh(world(2));
  const crawl = () => { let first = true; return run({ now: () => { if (!first) return t + 90_000; first = false; return t; } }); };
  one = crawl();
  check('a run without time for any group posts nothing and is no failure at first', one.judged === '' && one.res.failed === false && outcomes(one.res) === 'waiting,waiting', one);
  for (let i = 0; i < 5; i++) one = crawl();
  check('... after five minutes it is one', one.res.failed === true && /no run has finished this group for 5 minutes/.test(one.res.groups[0].description) && posts().length === 0, one);
  check('... until the group is done', run().res.failed === false && missing().length === 0);

  // the limit reaches the programs that are started (here with the real clock)
  const hang = path.join(tmp, 'hang.mjs');
  fs.writeFileSync(hang, 'setTimeout(() => {}, 60_000);');
  const env = { ...base, DODD_GH_BIN: hang };
  const from = Date.now();
  endBy(from + 1_000);
  let error = '';
  try {
    computeLevel(REPO, 11, env);
  } catch (e) {
    error = e.message;
  }
  const answer = runGh(['api', 'x'], { env, timeoutMs: 60_000 });
  endBy();
  check('a program that hangs is ended when the time is over', /ETIMEDOUT/.test(error) && answer.status === null && Date.now() - from < 20_000, { error, answer, ms: Date.now() - from });
  check('without a limit a call waits as long as it says', waitAtMost(5_000) === 5_000);
  put(world(1));
  report({ memory: null });
  check('the limit of a run ends with it', waitAtMost(1e9) === 1e9);
  const timeoutMin = Number(/^timeoutMin: (\d+)\b/m.exec(fs.readFileSync(path.join(HERE, '..', '..', 'modules', 'updates', 'jobs', 'council-queue-reporter', 'config.yaml'), 'utf8'))?.[1]);
  check('a run ends at least ten seconds before the scheduler ends the job', timeoutMin * MINUTE - RUN_MS >= 10_000, { timeoutMin });
}

// --- the command itself
{
  const ws = path.join(tmp, 'ws');
  const dir = path.join(ws, '.dodd', 'cache', 'council-queue-reporter');
  fs.mkdirSync(ws);
  const run = (args = [], env = {}) => counted(() => spawnSync(process.execPath, [path.join(HERE, 'council-queue-reporter.mjs'), '--repo', REPO, ...args], { encoding: 'utf8', env: { ...base, DODD_WORKSPACE_ROOT: ws, ...env } }));
  put(world(2));
  r = run(['--dry-run']);
  check('a dry run posts nothing and writes nothing', r.res.status === 0 && posts().length === 0 && !fs.existsSync(dir), r.res);
  run();
  r = run();
  const names = fs.readdirSync(dir).sort().join();
  check('the second run of the job starts gh once and exits 0', r.res.status === 0 && r.calls.join() === 'graphql' && posts().length === 2 && /unchanged success/.test(r.res.stdout) && names === 'last-run.json,queue-memory.json', { r, names });
  const written = JSON.parse(fs.readFileSync(path.join(dir, 'last-run.json'), 'utf8'));
  check('last-run.json has the fields it had, and says that the run ended', Object.keys(written).join() === 'at,repo,failed,error,fatal,groups,carries,small,unfinished' && written.unfinished === null, written);
  // the stop, and the way back as the message names it: the right token, the same configuration, and last-run.json deleted
  const other = { STUB_CREATOR: 'other-app[bot]', STUB_CREATOR_ID: '777' };
  change((st) => { st.statuses[group(11)] = []; });
  r = run([], other);
  const stop = r.res.status;
  r = run();
  check('the command stops for the wrong app, and stays stopped with the right token', stop === 1 && r.res.status === 1 && r.calls.length === 0 && /not posting/.test(r.res.stderr) && posts().length === 3, r);
  fs.rmSync(path.join(dir, 'last-run.json'));
  r = run();
  check('... until last-run.json is deleted: then it posts', r.res.status === 0 && posts().length === 4 && /posted success/.test(r.res.stdout), r);
  const kept = ['last-run.json', 'queue-memory.json'].map((f) => fs.readFileSync(path.join(dir, f), 'utf8'));
  check('neither file holds a token', kept.every((t) => !t.includes(TOKEN)));
  r = run(['--dry-run']);
  check('a dry run asks everything and leaves both files alone', r.res.status === 0 && r.calls.length > 5 && ['last-run.json', 'queue-memory.json'].every((f, i) => fs.readFileSync(path.join(dir, f), 'utf8') === kept[i]), r.calls.length);
}

console.log(`council-round selftest: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
