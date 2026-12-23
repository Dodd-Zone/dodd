#!/usr/bin/env node
// Self-test for council-gate.mjs, the group judge the reporter uses (and a read-only CLI): which PRs a merge group
// holds (the first-parent chain), and the `dodd/council` verdict it posts on the group commit
// (success only when every merged PR still has the head it was merged at and that head carries
// a council success from an allowlisted poster id, bound to that PR into stage with its base covered). The histories are real ones: a scratch queue run.
//
//   node ops/scripts/council-gate.selftest.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { isPermanentError, judgeGroup, parseCommitLines, queueEntries } from './council-gate.mjs';
import { HEAVY as HEAVY_JOBS, MAP_TEXT, world } from './fixtures/council-pr-world.mjs';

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
process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })); // a failure, a throw or process.exit leaves nothing behind
const stateFile = path.join(tmp, 'state.json');
// gh is a stub script over a JSON state file (fixtures/council-gh-stub.mjs), so nothing reaches GitHub.
const base = { ...process.env, DODD_GH_BIN: path.join(HERE, 'fixtures', 'council-gh-stub.mjs'), STUB_STATE: stateFile };
for (const k of ['GH_TOKEN', 'GITHUB_TOKEN', 'DODD_GH_ACCOUNTS', 'STUB_FAIL', 'STUB_TOKEN', 'DODD_COUNCIL_APP_BOT', 'DODD_COUNCIL_APP_BOT_ID', 'DODD_COUNCIL_APP_TOKEN_CMD', 'DODD_COUNCIL_REPO', 'DODD_MODULE_CONFIG']) delete base[k];
const put = (st) => fs.writeFileSync(stateFile, JSON.stringify({ posts: [], statuses: {}, subjects: [], prs: {}, ...st }));
const get = () => JSON.parse(fs.readFileSync(stateFile, 'utf8'));
const run = (script, args, env = {}) => spawnSync(process.execPath, [path.join(HERE, script), ...args], { encoding: 'utf8', env: { ...base, ...env } });
const REPO = 'o/r';

// --- the histories: tab-separated "sha parents subject", as the gate's jq prints them. Real data of a scratch
// merge queue (stacked groups): base be9d8b0 -> head 8a90dcc holds three queue merges (#3, #4, #5) and, on the
// PR side, their own commits (PR C was edited after its first commit).
const BASE = 'be9d8b0a2a8db609e822d4f0d1d16f23e97d887f';
const HEAD3 = '8a90dccae92e4976c1df1536ca0af67c499a1112';
const REAL = parseCommitLines([
  'ecaac295bf5fff26a2e9306e767ff62d6b4afd42\t2e0847dd3b4adb13ca1672ab03b3aa7865d745c9\tPR C: add c.txt',
  'a5a806f2a5610d87e4e156e1724ad3715f53d2d9\tecaac295bf5fff26a2e9306e767ff62d6b4afd42\tPR C: change after PASS',
  '23efe075109dc9012fab4765661cfef7c8543245\tbe9d8b0a2a8db609e822d4f0d1d16f23e97d887f\tPR D: add d.txt',
  'd3135d436037dfa61dda6e0766384f91a95e58e9\tbe9d8b0a2a8db609e822d4f0d1d16f23e97d887f\tPR E: add e.txt',
  'b187e4e8c0af9da8a0ad7f6973f1294d05cd1d24\tbe9d8b0a2a8db609e822d4f0d1d16f23e97d887f,a5a806f2a5610d87e4e156e1724ad3715f53d2d9\tMerge pull request #3 from Dodd-Zone/pr-c',
  '4c1a4552e2f0b59ab7ee144d3bc015f9380fea44\tb187e4e8c0af9da8a0ad7f6973f1294d05cd1d24,23efe075109dc9012fab4765661cfef7c8543245\tMerge pull request #4 from Dodd-Zone/pr-d',
  '8a90dccae92e4976c1df1536ca0af67c499a1112\t4c1a4552e2f0b59ab7ee144d3bc015f9380fea44,d3135d436037dfa61dda6e0766384f91a95e58e9\tMerge pull request #5 from Dodd-Zone/pr-e',
].join('\n'));
const HEADS = { 3: 'a5a806f2a5610d87e4e156e1724ad3715f53d2d9', 4: '23efe075109dc9012fab4765661cfef7c8543245', 5: 'd3135d436037dfa61dda6e0766384f91a95e58e9' };
check('parseCommitLines: sha, parents and subject', REAL.length === 7 && REAL[4].parents.length === 2 && REAL[0].parents.length === 1 && REAL[6].subject === 'Merge pull request #5 from Dodd-Zone/pr-e', REAL[4]);
let q = queueEntries(REAL, BASE, HEAD3);
check('queueEntries: the three queue merges of the first-parent chain, oldest first, with the head each merged', q.problems.length === 0 && JSON.stringify(q.entries.map((e) => [e.number, e.second])) === JSON.stringify([[3, HEADS[3]], [4, HEADS[4]], [5, HEADS[5]]]), q);
q = queueEntries(REAL, '4c1a4552e2f0b59ab7ee144d3bc015f9380fea44', HEAD3);
check('queueEntries: a stacked group (base = the group ahead) holds only its own merge', q.problems.length === 0 && q.entries.length === 1 && q.entries[0].number === 5, q);
// commits inside a PR's own history never count: a lower stacked PR merged into a feature branch
const DECOY = 'd'.repeat(40);
const withDecoy = [{ sha: DECOY, parents: ['c'.repeat(40), 'e'.repeat(40)], subject: 'Merge pull request #99 from o/lower-layer' }, ...REAL.map((c) => (c.sha === HEADS[5] ? { ...c, parents: [BASE, DECOY] } : c))];
q = queueEntries(withDecoy, BASE, HEAD3);
check('queueEntries: a PR number named by a commit inside a PR history (second-parent side) is never an entry', q.problems.length === 0 && q.entries.length === 3 && !q.entries.some((e) => e.number === 99), q);
q = queueEntries(REAL.slice(0, 6), BASE, HEAD3);
check('queueEntries: a chain that does not reach the base is a problem', q.problems.length === 1 && /does not reach/.test(q.problems[0]), q);
q = queueEntries([{ sha: HEAD3, parents: [BASE], subject: 'Fix a thing' }], BASE, HEAD3);
check('queueEntries: a first-parent commit that is not a PR merge is a problem', q.problems.length === 1 && /not a merge of one pull request/.test(q.problems[0]) && q.entries.length === 0, q);
q = queueEntries([{ sha: HEAD3, parents: [BASE, 'f'.repeat(40)], subject: 'Merge branch stage into x' }], BASE, HEAD3);
check('queueEntries: a merge that is not "Merge pull request #n" is a problem', q.problems.length === 1, q);
check('queueEntries: head == base is no entry', queueEntries([], BASE, BASE).entries.length === 0);

// --- the verdict, with injected lookups (the pure part)
const posters = new Set(['1001']);
const PRN = Object.fromEntries(Object.entries(HEADS).map(([n, h]) => [h, Number(n)]));
const bind = (n, base = BASE, branch = 'stage') => ` pr=${n} base=${branch}@${base}`;
// a council status as councilStatusOf returns it (bound to PR n into stage unless said otherwise)
const S = (state, creator = 'coordinator', id = '1001', n = 3, suffix = bind(n)) => ({ state, description: `PASS T1 9/9/9${suffix}`, creator, creatorId: id });
const lookups = (over = {}) => ({
  posters,
  pr: (r, n) => (over.prs?.[n] ?? { state: 'open', head: HEADS[n] }),
  council: (r, sha) => (over.council ? over.council(sha) : S('success', 'coordinator', '1001', PRN[sha])),
  covered: over.covered ?? (() => true),
  attest: over.attest ?? (() => ({ ok: true })),
});
let v = judgeGroup({ repo: REPO, base: BASE, head: HEAD3, env: {}, commits: REAL, ...lookups() });
check('judgeGroup: three PRs, each merged at its current head with a trusted PASS: success', v.ok && v.summary === 'council PASS on #3, #4, #5', v);
const small4 = (description) => judgeGroup({ repo: REPO, base: BASE, head: HEAD3, env: {}, commits: REAL, ...lookups({ council: (sha) => (sha === HEADS[4] ? { ...S('success'), description } : S('success', 'coordinator', '1001', PRN[sha])) }) });
v = small4(`small change, no review needed${bind(4)}`);
check('judgeGroup: a small change lands with its exact text, and the group says that nobody reviewed it', v.ok && v.summary === 'council PASS on #3, #4, #5 (no review needed: #4)' && v.prs.map((p) => p.small).join() === 'false,true,false', v);
v = small4(`small change, no review needed.${bind(4)}`);
check('judgeGroup: a text that only looks like it is no approval', !v.ok && /#4 .*neither a PASS nor the text for a small change/.test(v.summary), v);
v = judgeGroup({ repo: REPO, base: BASE, head: HEAD3, env: {}, commits: REAL, ...lookups({ prs: { 3: { state: 'open', head: 'f'.repeat(40) } } }) });
check('judgeGroup: a PR whose head moved after the group merged it (an old head A lands though B has the PASS): failure', !v.ok && /#3 was merged at a5a806f but its head is now fffffff/.test(v.summary), v);
v = judgeGroup({ repo: REPO, base: BASE, head: HEAD3, env: {}, commits: REAL, ...lookups({ council: (sha) => (sha === HEADS[4] ? S('success', 'mallory', '777', 4) : S('success', 'coordinator', '1001', PRN[sha])) }) });
check('judgeGroup: a PASS from a user id outside the allowlist: failure naming the PR', !v.ok && /#4 its dodd\/council status was posted by mallory \(id 777\)/.test(v.summary) && !/#3 /.test(v.summary), v);
v = judgeGroup({ repo: REPO, base: BASE, head: HEAD3, env: {}, commits: REAL, ...lookups({ council: () => S('success', 'coordinator', '1001', 3) }) });
check('judgeGroup: a PASS bound to another PR (copied onto this head) does not count', !v.ok && /#4 its dodd\/council status was given to PR #3, not #4/.test(v.summary) && /#5 its dodd\/council status was given to PR #3, not #5/.test(v.summary) && !/#3 /.test(v.summary), v);
v = judgeGroup({ repo: REPO, base: BASE, head: HEAD3, env: {}, commits: REAL, ...lookups({ council: (sha) => S('success', 'coordinator', '1001', PRN[sha], bind(PRN[sha], BASE, 'feat/lower')) }) });
check('judgeGroup: a PASS given against another branch than stage does not count', !v.ok && /was given against feat\/lower, not stage/.test(v.summary), v);
v = judgeGroup({ repo: REPO, base: BASE, head: HEAD3, env: {}, commits: REAL, ...lookups({ council: (sha) => S('success', 'coordinator', '1001', PRN[sha], '') }) });
check('judgeGroup: a PASS with no binding does not count', !v.ok && /not bound to a PR and base/.test(v.summary), v);
const asked = [];
v = judgeGroup({ repo: REPO, base: BASE, head: HEAD3, env: {}, commits: REAL, ...lookups({ covered: (r, b, tip) => { asked.push([b, tip]); return true; } }) });
check('judgeGroup: base coverage is asked against the tip each PR merged onto (its first parent)', v.ok && JSON.stringify(asked) === JSON.stringify([[BASE, BASE], [BASE, 'b187e4e8c0af9da8a0ad7f6973f1294d05cd1d24'], [BASE, '4c1a4552e2f0b59ab7ee144d3bc015f9380fea44']]), asked);
v = judgeGroup({ repo: REPO, base: BASE, head: HEAD3, env: {}, commits: REAL, ...lookups({ covered: (r, b, tip) => tip !== BASE }) });
check('judgeGroup: a PASS whose base is not in the history the PR merged onto fails', !v.ok && /#3 its council PASS was given against be9d8b0, which is not in the history it merged onto/.test(v.summary), v);
v = judgeGroup({ repo: REPO, base: BASE, head: HEAD3, env: {}, commits: REAL, ...lookups({ council: (sha) => S('success', 'github-actions[bot]', '41898282', PRN[sha]) }), posters: new Set(['1001', '41898282']) });
check('judgeGroup: a PASS posted by github-actions[bot] never counts, even when listed', !v.ok && /posted by github-actions\[bot\]/.test(v.summary), v);
v = judgeGroup({ repo: REPO, base: BASE, head: HEAD3, env: {}, commits: REAL, ...lookups(), posters: new Set() });
check('judgeGroup: an empty allowlist fails closed', !v.ok && /no council app bot is configured/.test(v.summary), v);
for (const [what, c] of [['no status', () => null], ['a FIX', () => S('failure')], ['a HOLD', () => S('pending')]]) {
  v = judgeGroup({ repo: REPO, base: BASE, head: HEAD3, env: {}, commits: REAL, ...lookups({ council: c }) });
  check(`judgeGroup: ${what}: failure`, !v.ok, v);
}
v = judgeGroup({ repo: REPO, base: BASE, head: HEAD3, env: {}, commits: REAL, ...lookups({ prs: { 5: { state: 'closed', head: HEADS[5] } } }) });
check('judgeGroup: a PR that is no longer open: failure', !v.ok && /#5 is closed/.test(v.summary), v);
v = judgeGroup({ repo: REPO, base: BASE, head: HEAD3, env: {}, commits: REAL, ...lookups(), pr: () => { throw new Error('HTTP 500'); } });
check('judgeGroup: a failed PR lookup: failure, marked retry (nothing is known)', !v.ok && v.retry && /lookup failed/.test(v.summary), v);
check('judgeGroup: a plain refusal is not a retry', !judgeGroup({ repo: REPO, base: BASE, head: HEAD3, env: {}, commits: REAL, ...lookups({ council: () => null }) }).retry);
v = judgeGroup({ repo: REPO, base: BASE, head: HEAD3, env: {}, commits: withDecoy, ...lookups() });
check('judgeGroup: a decoy merge inside a PR history (a lower stacked PR merged into the branch) is not looked up and does not block the group', v.ok && v.prs.every((p) => p.number !== 99), v);
v = judgeGroup({ repo: REPO, base: BASE, head: BASE, env: {}, commits: [], ...lookups() });
check('judgeGroup: a group with no PR merge is a failure, never a pass', !v.ok && /no pull request merge found/.test(v.summary), v);
// the real stale-head group of the scratch run: PR C was merged at ecaac29 and pushed to a5a806f meanwhile
const STALE = [{ sha: 'c0fd0071a9e52ced9fdf595b11f97dc3ddcef410', parents: ['55ddf62ea5912e61d0cebc7c246abda55182db5c', 'ecaac295bf5fff26a2e9306e767ff62d6b4afd42'], subject: 'Merge pull request #3 from Dodd-Zone/pr-c' }];
v = judgeGroup({ repo: REPO, base: '55ddf62ea5912e61d0cebc7c246abda55182db5c', head: 'c0fd0071a9e52ced9fdf595b11f97dc3ddcef410', env: {}, commits: STALE, ...lookups({ prs: { 3: { state: 'open', head: HEADS[3] } } }) });
check('judgeGroup: the stale-head group of the scratch run (merged ecaac29, head now a5a806f) fails', !v.ok && /#3 was merged at ecaac29 but its head is now a5a806f/.test(v.summary), v);

// --- the heavy jobs of a PR the base classifier ran with every group must have succeeded (attest: { ok, why })
const asked2 = [];
v = judgeGroup({ repo: REPO, base: BASE, head: HEAD3, env: {}, commits: REAL, ...lookups({ attest: (a) => { asked2.push([a.number, a.head, a.baseSha]); return { ok: true }; } }) });
check('judgeGroup: each PR is attested at its current head and the base its council PASS was bound to', v.ok && JSON.stringify(asked2) === JSON.stringify([3, 4, 5].map((n) => [n, HEADS[n], BASE])), asked2);
v = judgeGroup({ repo: REPO, base: BASE, head: HEAD3, env: {}, commits: REAL, ...lookups({ attest: (a) => (a.number === 4 ? { ok: false, why: 'checks-scripts: skipped' } : { ok: true }) }) });
check('judgeGroup: a PR whose heavy jobs are not attested fails the group, naming it, and is not a retry', !v.ok && !v.retry && /#4 heavy jobs are not attested: checks-scripts: skipped/.test(v.summary) && !/#3 /.test(v.summary), v);
v = judgeGroup({ repo: REPO, base: BASE, head: HEAD3, env: {}, commits: REAL, ...lookups({ attest: () => { throw new Error('gh api actions failed: HTTP 500'); } }) });
check('judgeGroup: an attestation lookup that fails is a retry, not a verdict', !v.ok && v.retry, v);
const askedAttest = [];
v = judgeGroup({ repo: REPO, base: BASE, head: HEAD3, env: {}, commits: REAL, ...lookups({ covered: () => false, attest: (a) => { askedAttest.push(a.number); return { ok: true }; } }) });
check('judgeGroup: a PR that fails an earlier step is not attested', !v.ok && askedAttest.length === 0, askedAttest);

// --- the queue's own list of PRs for the group must match the commits (a subject names a PR, nothing signs it)
v = judgeGroup({ repo: REPO, base: BASE, head: HEAD3, env: {}, commits: REAL, expected: [3, 4, 5], ...lookups() });
check('judgeGroup: the PRs the queue lists equal the PRs the commits name: pass', v.ok, v);
v = judgeGroup({ repo: REPO, base: BASE, head: HEAD3, env: {}, commits: REAL, expected: [3, 4], ...lookups() });
check('judgeGroup: a commit naming a PR the queue does not list for the group fails it', !v.ok && /name PR #5, which the merge queue does not list/.test(v.summary), v);
v = judgeGroup({ repo: REPO, base: BASE, head: HEAD3, env: {}, commits: REAL, expected: [3, 4, 5, 6], ...lookups() });
check('judgeGroup: a PR the queue lists but no commit merges fails it', !v.ok && /lists PR #6 for this group, but no commit of the group merges it/.test(v.summary), v);
// --- permanent lookup errors are a verdict, transient ones are a retry
check('isPermanentError: HTTP 404 and 422 only', isPermanentError(new Error('gh api repos/o/r/pulls/9 failed: gh: Not Found (HTTP 404)')) && isPermanentError(new Error('HTTP 422: Unprocessable')) && !isPermanentError(new Error('HTTP 500: stub failure')) && !isPermanentError(new Error('HTTP 4040')) && !isPermanentError(new Error('timeout')));
v = judgeGroup({ repo: REPO, base: BASE, head: HEAD3, env: {}, commits: REAL, ...lookups(), pr: () => { throw new Error('gh api repos/o/r/pulls/3 failed: HTTP 404'); } });
check('judgeGroup: a PR that is gone (HTTP 404) fails the group and is not a retry', !v.ok && !v.retry && /lookup failed/.test(v.summary), v);
v = judgeGroup({ repo: REPO, base: BASE, head: HEAD3, env: {}, commits: REAL, ...lookups({ covered: () => { throw new Error('gh api compare failed: HTTP 422'); } }) });
check('judgeGroup: a verdict base that cannot be compared (HTTP 422) fails the group and is not a retry', !v.ok && !v.retry, v);

// a 404 on the status lookup of a head is not a verdict: only the PR and the verdict's base lookups are permanent
v = judgeGroup({ repo: REPO, base: BASE, head: HEAD3, env: {}, commits: REAL, ...lookups({ council: () => { throw new Error('gh api statuses failed: HTTP 404'); } }) });
check('judgeGroup: a 404 on the council status lookup is a retry, not a failure', !v.ok && v.retry, v);
v = judgeGroup({ repo: REPO, base: BASE, head: HEAD3, env: {}, commits: REAL, ...lookups({ covered: () => { throw new Error('gh api compare failed: HTTP 404'); } }) });
check('judgeGroup: a 404 on the verdict\'s base comparison fails the group (permanent)', !v.ok && !v.retry, v);

// --- the CLI over the gh stub: statuses, the compare listing and the council app from the environment. It posts nothing.
const sha = (c) => c.repeat(40);
const tab = (c) => ({ sha: c.sha, parents: c.parents, subject: c.subject });
const GB = sha('c');
const GH = sha('d');
const m12 = sha('e');
const app = { login: 'council-app[bot]', id: 5001 };
const pass = (n) => [{ context: 'dodd/council', state: 'success', description: `PASS pr=${n} base=stage@${GB}`, creator: app }];
// the API surface the attestation reads for each PR (fixtures/council-pr-world.mjs): a ci.yml change, so every group, and every heavy job green
const prWorld = (n, head, o = {}) => world({ number: n, head, extraBases: [GB], ...o });
const w12 = prWorld(12, sha('1'));
const w9 = prWorld(9, sha('2'));
const cliState = ({ canned = {}, ...extra } = {}) => ({
  commits: [
    { sha: sha('1'), parents: [GB], subject: 'PR 12: a change' },
    { sha: m12, parents: [GB, sha('1')], subject: 'Merge pull request #12 from o/x' },
    { sha: GH, parents: [m12, sha('2')], subject: 'Merge pull request #9 from o/y' },
    { sha: sha('2'), parents: [GB], subject: 'PR 9: a change' },
  ].map(tab),
  prs: { 12: w12.pr, 9: w9.pr },
  canned: { ...w12.canned, ...w9.canned, ...canned },
  statuses: { [sha('1')]: pass(12), [sha('2')]: pass(9) },
  ...extra,
});
const gate = (env = {}) => run('council-gate.mjs', ['--repo', REPO, '--base', GB, '--head', GH], { DODD_COUNCIL_APP_BOT_ID: '5001', ...env });
put(cliState());
let r = gate();
check('CLI: every PR passed at its head by the council app: exit 0, and nothing is posted', r.status === 0 && get().posts.length === 0 && /council-gate: pass: council PASS on #12, #9/.test(r.stdout), r);
put(cliState({ prs: { 12: { ...w12.pr, head: sha('7') }, 9: w9.pr } }));
r = gate();
check('CLI: a PR pushed after the group merged it: exit 1, fail', r.status === 1 && /fail: not passed: #12 was merged at 1111111 but its head is now 7777777/.test(r.stdout) && get().posts.length === 0, r);
put(cliState());
r = gate({ DODD_COUNCIL_APP_BOT_ID: '' });
check('CLI: no council app bot id configured: nobody is trusted', r.status === 1 && /no council app bot is configured/.test(r.stdout), r);
put(cliState({ statuses: { [sha('1')]: [{ ...pass(12)[0], creator: { login: 'mallory', id: 777 } }], [sha('2')]: pass(9) } }));
r = gate();
check('CLI: a PASS from a user that is not the council app: fail naming it', r.status === 1 && /posted by mallory \(id 777\), who is not the council app \(5001\)/.test(r.stdout), r);
put(cliState({ compare: { [`${GB}...${GB}`]: 'diverged' } }));
r = gate();
check('CLI: a PASS whose base is not in the history it merged onto: fail', r.status === 1 && /not in the history it merged onto/.test(r.stdout), r);
put(cliState());
r = gate({ STUB_FAIL: 'compare' });
check('CLI: a failed commit listing is a retry, not a verdict', r.status === 1 && /council-gate: retry: cannot list the group/.test(r.stdout), r);
put(cliState());
r = gate({ STUB_FAIL: 'pulls/9' });
check('CLI: a failed PR lookup is a retry', r.status === 1 && /council-gate: retry:/.test(r.stdout), r);
put(cliState({ commits: [] }));
r = gate();
check('CLI: a listing that does not reach the base is a fail', r.status === 1 && /council-gate: fail: .*does not reach the group base/.test(r.stdout), r);
const ciText = fs.readFileSync(path.join(HERE, '..', '..', '.github', 'workflows', 'ci.yml'), 'utf8');
// the attestation through the real code and the stub: a PR's own run is not evidence, the Actions API is
// (PR 12's jobs and run are the ones varied; PR 9 gets the same files and a green run, since both share the merge-base tree)
const attested = (jobs, o = {}) => cliState({ canned: { ...prWorld(9, sha('2'), { files: o.files }).canned, ...prWorld(12, sha('1'), { jobs, ...o }).canned } });
const heavy = (name, conclusion) => ({ [name]: conclusion });
for (const [name, jobs, re] of [
  ['a heavy job skipped', heavy('checks-scripts', 'skipped'), /#12 heavy jobs are not attested: .*checks-scripts: skipped/],
  ['a heavy job cancelled', heavy('dashboard-e2e (3)', 'cancelled'), /dashboard-e2e \(3\): cancelled/],
  ['one part of the browser job missing from the run', heavy('dashboard-e2e (4)', null), /dashboard-e2e \(4\): missing/],
  ['a heavy job failed', heavy('checks (26)', 'failure'), /checks \(26\): failure/],
  ['a heavy job missing from the run', heavy('checks-dashboard', null), /checks-dashboard: missing/],
]) {
  put(attested(jobs));
  r = gate();
  check(`CLI: every group was required and ${name}: the group fails (not a retry)`, r.status === 1 && /council-gate: fail: /.test(r.stdout) && re.test(r.stdout) && !/#9 heavy/.test(r.stdout), r);
}
put(attested({}, { run: false }));
r = gate();
check('CLI: every group was required and the head has no ci run: fail', r.status === 1 && /council-gate: fail: .*#12 heavy jobs are not attested: the head has no .*ci\.yml run/.test(r.stdout), r);
put(attested({ 'ci-summary': 'failure', 'macos': 'failure' }));
r = gate();
check('CLI: only the heavy jobs of the BASE ci.yml are attested (a failed ci-summary or always-run job is not this check)', r.status === 0, r);
// a head that drops a heavy job from its own ci.yml: the expectation is the base's, so the run is missing it
const NO_E2E = Object.fromEntries([1, 2, 3, 4].map((n) => [`dashboard-e2e (${n})`, null]));
put(attested(NO_E2E, { headCi: ciText.replace(/\n  dashboard-e2e:[\s\S]*?\n  ci-summary:/, '\n  ci-summary:') }));
r = gate();
check('CLI: a head ci.yml that drops a heavy job does not drop it from the expectation', r.status === 1 && /dashboard-e2e \(1\): missing/.test(r.stdout), r);
// which run counts: the newest ci.yml run of THIS pull request on the head (a re-run), never another workflow's run, an unfinished one,
// or one that belongs to another pull request, another base branch or a fork (they can be green on the very same commit)
const SKIP = Object.fromEntries(HEAVY_JOBS.map((name) => [name, 'skipped']));
const own = (extra = {}) => ({ jobs: SKIP, ...extra }); // the PR's own run, its heavy jobs skipped
const prRef = (number, ref = 'stage', head = sha('1')) => ({ number, head: { sha: head }, base: { ref } });
const withRuns = (runs, o = {}) => attested({}, { runs, ...o });
const NOT_ATTESTED = /fail: .*#12 heavy jobs are not attested: /;
put(withRuns([{ id: 6001, run_number: 9, path: '.github/workflows/fake.yml' }, own()]));
r = gate();
check('CLI: a green run of ANOTHER workflow does not stand in for ci.yml', r.status === 1 && /fail: .*#12 heavy jobs are not attested: .*checks-scripts: skipped/.test(r.stdout), r);
put(withRuns([{ id: 5012, run_number: 1 }, own({ id: 5013, run_number: 2 })]));
r = gate();
check('CLI: the NEWEST ci.yml run counts (an older green run does not hide a newer skipped one)', r.status === 1 && /checks-scripts: skipped/.test(r.stdout), r);
put(withRuns([{ id: 5012, status: 'in_progress', conclusion: null }]));
r = gate();
check('CLI: a run that is not completed does not attest', r.status === 1 && /newest .*ci\.yml run is in_progress, not completed/.test(r.stdout), r);
put(withRuns([{ head_sha: sha('9'), pull_requests: [prRef(12)] }]));
r = gate();
check('CLI: a run listed for another head does not attest', r.status === 1 && /no .*ci\.yml run for pull request #12/.test(r.stdout), r);
// a newer GREEN run on the same commit that is not this pull request's
for (const [name, other] of [
  ['a fork (its run lists no pull request of this repository, its head repository is the fork)', { head_repository: { full_name: 'fork/r' }, pull_requests: [] }],
  ['a fork run that claims this pull request', { head_repository: { full_name: 'fork/r' }, pull_requests: [prRef(12)] }],
  ['another pull request into the same base', { pull_requests: [prRef(99)] }],
  ['this pull request listed against another base branch', { pull_requests: [prRef(12, 'release')] }],
  ['a run with no pull request at all', { pull_requests: [] }],
  ['another head listed in its pull request', { pull_requests: [prRef(12, 'stage', sha('9'))] }],
]) {
  put(withRuns([own(), { id: 6100, run_number: 7, ...other }]));
  r = gate();
  check(`CLI: a newer green run of ${name} on the same commit does not attest (the PR's own skipped run is the one that counts)`, r.status === 1 && NOT_ATTESTED.test(r.stdout) && /checks-scripts: skipped/.test(r.stdout), r);
}
put(withRuns([{ id: 6100, run_number: 7, pull_requests: [prRef(99)] }, { id: 6101, run_number: 8, head_repository: { full_name: 'fork/r' }, pull_requests: [] }]));
r = gate();
check('CLI: when only other pull requests\' and forks\' runs exist there is no PASS, and the reason says a retarget needs a fresh run', r.status === 1 && /council-gate: fail: .*no .*ci\.yml run for pull request #12 into stage.*fresh CI run after the retarget/.test(r.stdout), r);
// GitHub fills a run's pull_requests from the pull request as it is NOW, so a run from before a retarget lists the new base: the pull
// request's timeline (base_ref_changed) is what says the run ran against another base
const RETARGET = { event: 'base_ref_changed', created_at: '2026-12-15T10:00:00Z' };
put(withRuns([{ created_at: '2026-12-14T09:00:00Z' }], { timeline: [RETARGET] }));
r = gate();
check('CLI: a run created before the pull request was retargeted does not attest, although the run now lists the new base', r.status === 1 && /council-gate: fail: .*no .*ci\.yml run for pull request #12 into stage.*fresh CI run after the retarget/.test(r.stdout), r);
put(withRuns([{ created_at: '2026-12-15T10:00:01Z' }], { timeline: [RETARGET] }));
r = gate();
check('CLI: a run created after the retarget attests', r.status === 0, r);
put(withRuns([{ created_at: '2026-12-15T10:00:00Z' }], { timeline: [RETARGET] }));
r = gate();
check('CLI: a run created in the same second as the retarget does not attest (strictly after)', r.status === 1 && /no .*ci\.yml run for pull request #12/.test(r.stdout), r);
// GitHub retargets a stacked pull request by itself when the branch it was based on is deleted: no base_ref_changed, an automatic_base_change_succeeded
const AUTO = { event: 'automatic_base_change_succeeded', created_at: '2026-12-15T10:00:00Z' };
put(withRuns([{ created_at: '2026-12-14T09:00:00Z' }], { timeline: [AUTO] }));
r = gate();
check('CLI: a run from before an AUTOMATIC retarget (the base branch was deleted) does not attest', r.status === 1 && /no .*ci\.yml run for pull request #12/.test(r.stdout), r);
put(withRuns([{ created_at: '2026-12-15T10:00:01Z' }], { timeline: [AUTO] }));
r = gate();
check('CLI: a run created after an automatic retarget attests', r.status === 0, r);
put(withRuns([{ created_at: '2026-12-16T09:00:00Z' }], { timeline: [RETARGET, { event: 'automatic_base_change_succeeded', created_at: '2026-12-17T00:00:00Z' }] }));
r = gate();
check('CLI: the latest of a manual and an automatic base change counts', r.status === 1 && /no .*ci\.yml run for pull request #12/.test(r.stdout), r);
put(withRuns([{}], { timeline: [{ event: 'automatic_base_change_succeeded' }] }));
r = gate();
check('CLI: an automatic base change without a time fails closed too', r.status === 1 && /council-gate: retry: .*automatic_base_change_succeeded event.*no readable time/.test(r.stdout), r);
check('CLI: the refusal says to push a new commit or close and reopen (a re-run keeps its old time)', (put(withRuns([{ created_at: '2026-12-14T09:00:00Z' }], { timeline: [RETARGET] })), /push a new commit, or close and reopen the pull request/.test(gate().stdout)));
put(withRuns([{ created_at: '2026-12-16T09:00:00Z' }], { timeline: [{ event: 'labeled', created_at: '2026-12-17T00:00:00Z' }, { event: 'base_ref_changed', created_at: '2026-12-10T00:00:00Z' }, RETARGET] }));
r = gate();
check('CLI: the LATEST base change counts (earlier ones and other events do not move the line)', r.status === 0, r);
put(withRuns([{ created_at: '2026-12-16T09:00:00Z' }], { timeline: [RETARGET, { event: 'base_ref_changed', created_at: '2026-12-17T00:00:00Z' }] }));
r = gate();
check('CLI: a second retarget after the run makes the run stale again', r.status === 1 && /no .*ci\.yml run for pull request #12/.test(r.stdout), r);
put(withRuns([{ created_at: '2026-12-16T09:00:00Z' }], { timeline: [...Array.from({ length: 100 }, () => ({ event: 'commented', created_at: '2026-12-01T00:00:00Z' })), { event: 'base_ref_changed', created_at: '2026-12-17T00:00:00Z' }] }));
r = gate();
check('CLI: the timeline is read page by page (a base change on page 2 counts)', r.status === 1 && /no .*ci\.yml run for pull request #12/.test(r.stdout), r);
put(withRuns([{}], { timeline: [{ event: 'base_ref_changed' }] }));
r = gate();
check('CLI: a base_ref_changed event without a time fails closed: retried, nothing attested', r.status === 1 && /council-gate: retry: .*no readable time/.test(r.stdout), r);
r = (put(withRuns([{}])), gate({ STUB_FAIL: 'timeline' }));
check('CLI: a timeline that cannot be read fails closed (a retry, never a PASS)', r.status === 1 && /council-gate: retry: /.test(r.stdout), r);
put(withRuns([{}], { timeline: Array.from({ length: 2001 }, () => ({ event: 'commented', created_at: '2026-12-01T00:00:00Z' })) }));
r = gate();
check('CLI: a timeline longer than the page cap fails closed (cannot tell when the base last changed): a retry, never a PASS', r.status === 1 && /council-gate: retry: .*more than 2000 events/.test(r.stdout), r);
put(withRuns([{ created_at: 'not a time' }], { timeline: [RETARGET] }));
r = gate();
check('CLI: a run without a readable creation time does not attest once the pull request was retargeted', r.status === 1 && /no .*ci\.yml run for pull request #12/.test(r.stdout), r);
// the pull request's own branch and repository, the run's event
put(withRuns([own(), { id: 6200, run_number: 7, head_branch: 'other-branch', pull_requests: [prRef(12)] }]));
r = gate();
check('CLI: a newer green run of ANOTHER BRANCH on the same commit that lists this pull request does not attest', r.status === 1 && NOT_ATTESTED.test(r.stdout) && /checks-scripts: skipped/.test(r.stdout), r);
{
  const st = withRuns([{ id: 6201, run_number: 7, head_branch: 'other-branch' }]);
  st.prs[99] = { state: 'open', head: sha('1'), headRef: 'other-branch', base: 'stage', changedFiles: 1 };
  put(st);
  r = gate();
  check('CLI: the same commit as the head of another pull request from another branch: its run (listing only that pull request) does not attest', r.status === 1 && /no .*ci\.yml run for pull request #12/.test(r.stdout), r);
}
{
  const st = withRuns([own()]);
  st.prs[99] = { state: 'open', head: sha('1'), headRef: 'branch-12', base: 'release', changedFiles: 1 };
  st.canned[`repos/${REPO}/actions/runs?head_sha=${sha('1')}&event=pull_request&per_page=100`] = { workflow_runs: [{ ...st.canned[`repos/${REPO}/actions/runs?head_sha=${sha('1')}&event=pull_request&per_page=100`].workflow_runs[0], jobs: undefined }] };
  put(st);
  r = gate();
  check('CLI: a run that lists this pull request AND another one from the same branch (into another base) is ambiguous: no PASS', r.status === 1 && /no .*ci\.yml run for pull request #12/.test(r.stdout), r);
}
put(withRuns([own({ head_branch: 'branch-12', pull_requests: [prRef(99, 'release')] }), { id: 6202, run_number: 7, pull_requests: [prRef(99, 'release')] }]));
r = gate();
check('CLI: a run of the same branch listing only a pull request into another base does not attest', r.status === 1 && /no .*ci\.yml run for pull request #12/.test(r.stdout), r);
for (const event of ['push', 'pull_request_target', 'workflow_dispatch']) {
  put(withRuns([own(), { id: 6203, run_number: 7, event }]));
  r = gate();
  check(`CLI: a newer green run of a ${event} event does not attest`, r.status === 1 && NOT_ATTESTED.test(r.stdout) && /checks-scripts: skipped/.test(r.stdout), r);
}
{
  const st = withRuns([{}]);
  st.prs[12] = { ...st.prs[12], headRepo: 'fork/r' };
  put(st);
  r = gate();
  check('CLI: a pull request from a fork is not attested (its head repository is not this repository)', r.status === 1 && /pull request #12 is not from a branch of o\/r/.test(r.stdout), r);
}
put(withRuns([{ head_repository: { full_name: 'fork/r' }, pull_requests: [prRef(12)] }]));
r = gate();
check('CLI: a run whose head repository is a fork does not attest even if it lists this pull request', r.status === 1 && /no .*ci\.yml run for pull request #12/.test(r.stdout), r);
// a re-run: the run is at attempt 2, so the jobs must be those of attempt 2
const jobRecs = (id, attempt, over = {}) => [...HEAVY_JOBS, 'ci-summary'].map((name) => ({ name, run_id: id, run_attempt: attempt, status: 'completed', conclusion: 'success', ...over }));
put(withRuns([{ id: 5012, run_attempt: 2, jobRecords: jobRecs(5012, 1) }]));
r = gate();
check('CLI: jobs of an earlier attempt do not attest a run that was re-run (attempt 2)', r.status === 1 && /not all of its attempt 2/.test(r.stdout), r);
put(withRuns([{ id: 5012, run_attempt: 2, jobRecords: jobRecs(5012, 2) }]));
r = gate();
check('CLI: the jobs of the run\'s own latest attempt attest it', r.status === 0, r);
put(withRuns([{ id: 5012, jobRecords: jobRecs(7777, 1) }]));
r = gate();
check('CLI: jobs that belong to another run do not attest', r.status === 1 && /not all of its attempt 1/.test(r.stdout), r);
put(withRuns([{ id: 5012, jobRecords: [...jobRecs(5012, 1), { name: 'checks-scripts', run_id: 5012, run_attempt: 1, status: 'completed', conclusion: 'skipped' }] }]));
r = gate();
check('CLI: two jobs with the same display name (one green, one skipped) do not attest: exactly one per name', r.status === 1 && /checks-scripts: 2 jobs with this name/.test(r.stdout), r);
// a base map this code cannot use will not heal by retrying: a failure, never a retry
put(attested({}, { map: MAP_TEXT.replace('"schema": 1', '"schema": 99') }));
r = gate();
check('CLI: an unknown schema of the base map fails the gate (exit 1, "fail", not "retry")', r.status === 1 && /council-gate: fail: .*base path map cannot be used/.test(r.stdout) && !/council-gate: retry/.test(r.stdout), r);
// the head moves to another commit between the gate's read of the PR and the classifier's: the attestation is for the head that was merged
put(cliState({ prs: { 12: { ...w12.pr, headSeq: [sha('1'), sha('7')] }, 9: w9.pr }, canned: prWorld(12, sha('7')).canned }));
r = gate();
check('CLI: a head that moves between the gate and the classifier fails the PR (the classifier read another commit)', r.status === 1 && /#12 heavy jobs are not attested: the classifier read 7777777, not the head 1111111/.test(r.stdout), r);
// not every group: nothing to attest (a docs-only PR's heavy jobs are skipped by design)
put(attested(SKIP, { files: [{ filename: 'docs/a.md', status: 'modified' }] }));
r = gate();
check('CLI: a docs-only PR (not every group) is not attested: its skipped heavy jobs are fine', r.status === 0, r);
put(attested({ 'checks-scripts': 'skipped' }, { files: [{ filename: 'ops/scripts/x.mjs', status: 'modified' }] }));
r = gate();
check('CLI: an unmapped path selects every group, so it is attested', r.status === 1 && /checks-scripts: skipped/.test(r.stdout), r);
check('CLI: exit 2 without a head, and no --dry-run any more', run('council-gate.mjs', ['--repo', REPO]).status === 2 && run('council-gate.mjs', ['--repo', REPO, '--base', GB, '--head', GH, '--dry-run']).status === 2);

// --- gh starts from the core's folder, whatever the folder holds in which a script is started. Here it holds a gh of its own
// (node, which runs the api.js or auth.js beside it), and no other gh can be found.
const started = path.join(tmp, 'started');
const nothing = path.join(tmp, 'nothing');
for (const dir of [started, nothing]) fs.mkdirSync(dir);
if (process.platform === 'win32') fs.copyFileSync(process.execPath, path.join(started, 'gh.exe'));
for (const word of ['api', 'auth']) fs.writeFileSync(path.join(started, `${word}.js`), "require('node:fs').appendFileSync(require('node:path').join(__dirname, 'ran.txt'), process.argv.slice(1).join(' ') + '\\n'); console.log('{}');");
fs.writeFileSync(path.join(tmp, 'token.mjs'), "process.stdout.write('not-a-real-token');");
const ownGh = { ...Object.fromEntries(Object.entries(base).filter(([k]) => !/^(path|DODD_GH_BIN|NoDefaultCurrentDirectoryInExePath)$/i.test(k))), PATH: nothing, DODD_GH_ACCOUNTS: 'o=someone', DODD_COUNCIL_APP_ID: '9001', DODD_COUNCIL_APP_BOT_ID: '5001', DODD_COUNCIL_APP_BOT: 'council-app[bot]', DODD_COUNCIL_APP_TOKEN_CMD: JSON.stringify([process.execPath, path.join(tmp, 'token.mjs')]) };
for (const [script, args] of [['council-gate.mjs', ['--repo', REPO, '--base', GB, '--head', GH]], ['council-status.mjs', ['--repo', REPO, '--pr', '12', '--sha', GH, '--state', 'HOLD']]]) {
  r = spawnSync(process.execPath, [path.join(HERE, script), ...args], { cwd: started, encoding: 'utf8', env: ownGh });
  const ran = path.join(started, 'ran.txt');
  check(`${script}: gh is not taken from the folder the command is started in`, r.status === 1 && /spawnSync gh ENOENT/.test(r.stdout + r.stderr) && !fs.existsSync(ran), [r.stdout, r.stderr, fs.existsSync(ran) && fs.readFileSync(ran, 'utf8')]);
  fs.rmSync(ran, { force: true });
}

// --- ci.yml no longer carries the gate: a job of the group's own workflow is the PR's to edit
check('ci.yml: there is no council-gate job, no statuses: write and no poster variable', !/^  council-gate:$/m.test(ciText) && !/statuses: write/.test(ciText) && !/COUNCIL_STATUS_POSTERS/.test(ciText) && !/council-gate\.mjs/.test(ciText.replace(/#.*$/gm, '')));
check('ci.yml: the comment says where the council status comes from (the out-of-band reporter, pinned in the ruleset) and that the council does not enforce CI-change review', /council-queue-reporter/.test(ciText) && /does not enforce that CI changes are/.test(ciText) && !/the council always reviews it/.test(ciText));

console.log(`council-gate selftest: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
