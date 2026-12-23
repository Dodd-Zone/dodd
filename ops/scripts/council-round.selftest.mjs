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
import { reportOnce } from './council-queue-reporter.mjs';
import { codeVersion, levelWith, openMemory, readRound } from './council-round.mjs';
import { appEnv, councilConfig } from './lib/council.mjs';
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
const base = { ...process.env, DODD_GH_BIN: path.join(HERE, 'fixtures', 'council-gh-stub.mjs'), STUB_STATE: stateFile, STUB_LOG: logFile, STUB_TOKEN: TOKEN, STUB_USERS_NEED_TOKEN: '1', DODD_COUNCIL_APP_ID: '9001', DODD_COUNCIL_APP_BOT_ID: '5001', DODD_COUNCIL_APP_BOT: 'council-app[bot]', DODD_COUNCIL_APP_TOKEN_CMD: JSON.stringify([process.execPath, tokenScript]) };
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
for (const [name, act] of [["GitHub's list of commits is behind the head", (st) => { st.prs[12].lastCommit = hex(98); }], ['more CI runs than the answer lists', (st) => { st.set = { 'mergeQueue.entries.nodes.1.pullRequest.commits.nodes.0.commit.checkSuites.totalCount': 40 }; }]]) {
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
  P, `${P}.nodes`, `${P}.pageInfo`, `${P}.totalCount`, ...['number', 'headRefOid', 'baseRefOid', 'commits'].map((f) => `${P}.nodes.0.${f}`), ...['oid', 'status', 'parents', 'parents.nodes.0.status'].map((f) => `${M}.${f}`)]) stopped(`without ${field}`, (st) => { st.drop = [field]; });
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
  check('no wait ends later than 75 seconds after the start of the run', ends.length > 4 && ends.at(-1) <= 75_000 && res.groups.length === 6 && posts().length === 6, { ends });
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

// --- the command itself
{
  const ws = path.join(tmp, 'ws');
  const dir = path.join(ws, '.dodd', 'cache', 'council-queue-reporter');
  fs.mkdirSync(ws);
  const run = (args = []) => counted(() => spawnSync(process.execPath, [path.join(HERE, 'council-queue-reporter.mjs'), '--repo', REPO, ...args], { encoding: 'utf8', env: { ...base, DODD_WORKSPACE_ROOT: ws } }));
  put(world(2));
  r = run(['--dry-run']);
  check('a dry run posts nothing and writes nothing', r.res.status === 0 && posts().length === 0 && !fs.existsSync(dir), r.res);
  run();
  r = run();
  const names = fs.readdirSync(dir).sort().join();
  check('the second run of the job starts gh once and exits 0', r.res.status === 0 && r.calls.join() === 'graphql' && posts().length === 2 && /unchanged success/.test(r.res.stdout) && names === 'last-run.json,queue-memory.json', { r, names });
  check('last-run.json has the fields it had', Object.keys(JSON.parse(fs.readFileSync(path.join(dir, 'last-run.json'), 'utf8'))).join() === 'at,repo,failed,error,fatal,groups,carries,small');
  const kept = ['last-run.json', 'queue-memory.json'].map((f) => fs.readFileSync(path.join(dir, f), 'utf8'));
  check('neither file holds a token', kept.every((t) => !t.includes(TOKEN)));
  r = run(['--dry-run']);
  check('a dry run asks everything and leaves both files alone', r.res.status === 0 && r.calls.length > 5 && ['last-run.json', 'queue-memory.json'].every((f, i) => fs.readFileSync(path.join(dir, f), 'utf8') === kept[i]), r.calls.length);
}

console.log(`council-round selftest: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
