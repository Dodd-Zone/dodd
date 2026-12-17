#!/usr/bin/env node
// Self-test for council-gate.mjs, the merge_group job of ci.yml: which PRs a merge group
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
import { judgeGroup, parseCommitLines, queueEntries } from './council-gate.mjs';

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
});
let v = judgeGroup({ repo: REPO, base: BASE, head: HEAD3, env: {}, commits: REAL, ...lookups() });
check('judgeGroup: three PRs, each merged at its current head with a trusted PASS: success', v.ok && v.summary === 'council PASS on #3, #4, #5', v);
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
check('judgeGroup: an empty allowlist fails closed', !v.ok && /COUNCIL_STATUS_POSTERS is empty or unset/.test(v.summary), v);
for (const [what, c] of [['no status', () => null], ['a FIX', () => S('failure')], ['a HOLD', () => S('pending')]]) {
  v = judgeGroup({ repo: REPO, base: BASE, head: HEAD3, env: {}, commits: REAL, ...lookups({ council: c }) });
  check(`judgeGroup: ${what}: failure`, !v.ok, v);
}
v = judgeGroup({ repo: REPO, base: BASE, head: HEAD3, env: {}, commits: REAL, ...lookups({ prs: { 5: { state: 'closed', head: HEADS[5] } } }) });
check('judgeGroup: a PR that is no longer open: failure', !v.ok && /#5 is closed/.test(v.summary), v);
v = judgeGroup({ repo: REPO, base: BASE, head: HEAD3, env: {}, commits: REAL, ...lookups(), pr: () => { throw new Error('HTTP 500'); } });
check('judgeGroup: a failed PR lookup: failure', !v.ok && /lookup failed/.test(v.summary), v);
v = judgeGroup({ repo: REPO, base: BASE, head: HEAD3, env: {}, commits: withDecoy, ...lookups() });
check('judgeGroup: a decoy merge inside a PR history (a lower stacked PR merged into the branch) is not looked up and does not block the group', v.ok && v.prs.every((p) => p.number !== 99), v);
v = judgeGroup({ repo: REPO, base: BASE, head: BASE, env: {}, commits: [], ...lookups() });
check('judgeGroup: a group with no PR merge is a failure, never a pass', !v.ok && /no pull request merge found/.test(v.summary), v);
// the real stale-head group of the scratch run: PR C was merged at ecaac29 and pushed to a5a806f meanwhile
const STALE = [{ sha: 'c0fd0071a9e52ced9fdf595b11f97dc3ddcef410', parents: ['55ddf62ea5912e61d0cebc7c246abda55182db5c', 'ecaac295bf5fff26a2e9306e767ff62d6b4afd42'], subject: 'Merge pull request #3 from Dodd-Zone/pr-c' }];
v = judgeGroup({ repo: REPO, base: '55ddf62ea5912e61d0cebc7c246abda55182db5c', head: 'c0fd0071a9e52ced9fdf595b11f97dc3ddcef410', env: {}, commits: STALE, ...lookups({ prs: { 3: { state: 'open', head: HEADS[3] } } }) });
check('judgeGroup: the stale-head group of the scratch run (merged ecaac29, head now a5a806f) fails', !v.ok && /#3 was merged at ecaac29 but its head is now a5a806f/.test(v.summary), v);

// --- the CLI over the gh stub: statuses, the compare listing and the allowlist from the environment
const sha = (c) => c.repeat(40);
const tab = (c) => ({ sha: c.sha, parents: c.parents, subject: c.subject });
const GB = sha('c');
const GH = sha('d');
const m12 = sha('e');
const cliState = (extra = {}) => ({
  commits: [
    { sha: sha('1'), parents: [GB], subject: 'PR 12: a change' },
    { sha: m12, parents: [GB, sha('1')], subject: 'Merge pull request #12 from o/x' },
    { sha: GH, parents: [m12, sha('2')], subject: 'Merge pull request #9 from o/y' },
    { sha: sha('2'), parents: [GB], subject: 'PR 9: a change' },
  ].map(tab),
  prs: { 12: { state: 'open', head: sha('1') }, 9: { state: 'open', head: sha('2') } },
  statuses: { [sha('1')]: [{ context: 'dodd/council', state: 'success', description: `PASS pr=12 base=stage@${GB}`, creator: { login: 'coordinator', id: 1001 } }], [sha('2')]: [{ context: 'dodd/council', state: 'success', description: `PASS pr=9 base=stage@${GB}`, creator: { login: 'coordinator', id: 1001 } }] },
  ...extra,
});
const gate = (env = {}, extra = []) => run('council-gate.mjs', ['--repo', REPO, '--base', GB, '--head', GH, ...extra], { COUNCIL_STATUS_POSTERS: '1001', ...env });
put(cliState());
let r = gate();
let st = get();
check('CLI: every PR passed at its head: exit 0 and success posted on the group sha', r.status === 0 && st.posts.length === 1 && st.posts[0].sha === GH && st.posts[0].state === 'success' && /#12, #9/.test(st.posts[0].description), { r, posts: st.posts });
put(cliState({ prs: { 12: { state: 'open', head: sha('7') }, 9: { state: 'open', head: sha('2') } } }));
r = gate();
check('CLI: a PR pushed after the group merged it: failure posted on the group sha, exit 1', r.status === 1 && get().posts[0]?.state === 'failure' && /#12 was merged at 1111111 but its head is now 7777777/.test(get().posts[0]?.description), { r, posts: get().posts });
put(cliState());
r = gate({ COUNCIL_STATUS_POSTERS: '' });
check('CLI: no COUNCIL_STATUS_POSTERS: failure, nobody is trusted', r.status === 1 && get().posts[0]?.state === 'failure' && /COUNCIL_STATUS_POSTERS/.test(get().posts[0]?.description), { r, posts: get().posts });
put(cliState());
r = gate({ COUNCIL_STATUS_POSTERS: '4242' });
check('CLI: a PASS from a user id outside COUNCIL_STATUS_POSTERS: failure', r.status === 1 && /not in COUNCIL_STATUS_POSTERS/.test(get().posts[0]?.description), { r, posts: get().posts });
put(cliState({ compare: { [`${GB}...${GB}`]: 'diverged' } }));
r = gate();
check('CLI: a PASS whose base is not in the history it merged onto: failure', r.status === 1 && /not in the history it merged onto/.test(get().posts[0]?.description), { r, posts: get().posts });
put(cliState());
r = gate({ STUB_FAIL: 'compare' });
check('CLI: a failed commit listing is a failure', r.status === 1 && get().posts[0]?.state === 'failure' && /cannot list the group/.test(get().posts[0]?.description), { r, posts: get().posts });
put(cliState());
r = gate({ STUB_FAIL: 'pulls/9' });
check('CLI: a failed PR lookup is a failure', r.status === 1 && get().posts[0]?.state === 'failure', { r, posts: get().posts });
put(cliState({ commits: [] }));
r = gate();
check('CLI: a listing that does not reach the base is a failure', r.status === 1 && /does not reach the group base/.test(get().posts[0]?.description), { r, posts: get().posts });
put(cliState());
r = gate({}, ['--dry-run']);
check('CLI: --dry-run decides and posts nothing', r.status === 0 && get().posts.length === 0 && /success/.test(r.stdout), r);
check('CLI: exit 2 without a head', run('council-gate.mjs', ['--repo', REPO]).status === 2);

// --- ci.yml wires the gate: the group's SHAs and the allowlist variable reach the script, merge_group only
const ciText = fs.readFileSync(path.join(HERE, '..', '..', '.github', 'workflows', 'ci.yml'), 'utf8');
const gateJob = (ciText.split('\n  council-gate:\n')[1] ?? '').split(/\n  [\w-]+:\n/)[0];
check('ci.yml: council-gate runs only on merge_group, with statuses: write and the poster allowlist variable', ["if: github.event_name == 'merge_group'", 'statuses: write', 'COUNCIL_STATUS_POSTERS: ${{ vars.COUNCIL_STATUS_POSTERS }}', 'BASE_SHA: ${{ github.event.merge_group.base_sha }}', 'HEAD_SHA: ${{ github.event.merge_group.head_sha }}', 'node ops/scripts/council-gate.mjs'].every((t) => gateJob.includes(t)), gateJob);
check('ci.yml: the comment states the real limit (interim, not a trust root, the ruleset stays unapplied) and no longer claims the council enforces CI-change review', /INTERIM and NOT a trust root/.test(ciText) && /must NOT be applied/.test(ciText) && /does not enforce that CI changes are/.test(ciText) && !/the council always reviews it/.test(ciText));

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`council-gate selftest: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
