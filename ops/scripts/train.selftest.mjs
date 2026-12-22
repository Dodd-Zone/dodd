#!/usr/bin/env node
// Self-test for ops/scripts/train.mjs against a local bare-repo "GitHub" (PR heads
// at refs/pull/<n>/head) and a stub gh (DODD_GH_BIN): create, status, land, drop
// and their refusals. No network.
//
//   node ops/scripts/train.selftest.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { passedPushChecks } from './lib/release-flow.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TRAIN = path.join(HERE, 'train.mjs');

const partArg = process.argv.includes('--part') ? process.argv[process.argv.indexOf('--part') + 1] : null;
if (!partArg) {
  const self = fileURLToPath(import.meta.url);
  const runs = await Promise.all(['1', '2', '3'].map((p) => new Promise((resolve) => {
    const c = spawn(process.execPath, [self, '--part', p], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let out = '';
    let err = '';
    c.stdout.on('data', (d) => { out += d; });
    c.stderr.on('data', (d) => { err += d; });
    c.on('close', (code) => resolve({ code: code ?? 1, out, err }));
  })));
  let totalPassed = 0;
  let totalFailed = 0;
  for (const r of runs) {
    const lines = r.out.trimEnd().split(/\r?\n/);
    const m = /^train selftest: (\d+) passed, (\d+) failed$/.exec(lines.at(-1) ?? '');
    if (m) { totalPassed += Number(m[1]); totalFailed += Number(m[2]); lines.pop(); }
    else if (r.code !== 0) totalFailed += 1;
    if (lines.length && lines.some(Boolean)) console.log(lines.join('\n'));
    if (r.err) process.stderr.write(r.err);
  }
  console.log(`train selftest: ${totalPassed} passed, ${totalFailed} failed`);
  process.exit(totalFailed || runs.some((r) => r.code !== 0) ? 1 : 0);
}
const want = (p) => partArg === 'all' || partArg === p;

let passed = 0;
let failed = 0;
const check = (name, cond, detail = '') => {
  if (cond) passed++;
  else {
    failed++;
    console.log(`FAIL ${name}${detail ? `\n     ${JSON.stringify(detail).slice(0, 1500)}` : ''}`);
  }
};

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), `train-selftest-${partArg}-`));
const gitEnv = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GIT_CONFIG_NOSYSTEM: '1' };
const sh = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', env: gitEnv, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const put = (file, s) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, s);
};
const origin = path.join(tmp, 'origin.git');
const seed = path.join(tmp, 'seed');
const dir = path.join(tmp, 'checkout');
const state = path.join(tmp, 'gh-state.json');
const log = path.join(tmp, 'gh-calls.jsonl');
const ref = (r) => {
  try {
    return execFileSync('git', ['--git-dir', origin, 'rev-parse', '--verify', '--quiet', r], { encoding: 'utf8' }).trim();
  } catch {
    return null;
  }
};

// The stub gh: PRs and CI runs come from gh-state.json; a PR reads MERGED once its
// head is in origin's stage, as on GitHub.
const stub = path.join(tmp, 'gh-stub.mjs');
put(stub, [
  "import fs from 'node:fs';",
  "import { spawnSync } from 'node:child_process';",
  'const args = process.argv.slice(2);',
  "fs.appendFileSync(process.env.STUB_LOG, JSON.stringify(args) + '\\n');",
  "const st = JSON.parse(fs.readFileSync(process.env.STUB_STATE, 'utf8'));",
  "const out = (o) => { process.stdout.write(JSON.stringify(o) + '\\n'); process.exit(0); };",
  "if (args[0] === 'pr' && args[1] === 'view') {",
  '  const p = st.prs[args[2]];',
  "  if (!p) { process.stderr.write('no such PR\\n'); process.exit(1); }",
  "  const inStage = spawnSync('git', ['--git-dir', process.env.STUB_ORIGIN, 'merge-base', '--is-ancestor', p.headRefOid, 'stage']).status === 0;",
  "  out({ number: Number(args[2]), state: p.state ?? (inStage ? 'MERGED' : 'OPEN'), baseRefName: 'stage', headRefOid: p.headRefOid, title: p.title, url: 'https://github.com/o/r/pull/' + args[2] });",
  '}',
  // The council status of a head (state.council[sha]: 'none' or { state, login, id, pr, base, branch, bound };
  // default: a success from "coordinator" (id 1001) bound to the PR of that head into stage at the current
  // stage tip). The council app's bot is the machine configuration DODD_COUNCIL_APP_BOT_ID (default "1001" here).
  "if (args[0] === 'api' && /\\/commits\\/[0-9a-f]+\\/statuses/.test(args[1])) {",
  "  const sha = /\\/commits\\/([0-9a-f]+)\\/statuses/.exec(args[1])[1];",
  "  const c = st.council?.[sha] ?? { state: 'success', login: 'coordinator' };",
  "  const pr = c.pr ?? Object.keys(st.prs).find((n) => st.prs[n].headRefOid === sha);",
  "  const tip = spawnSync('git', ['--git-dir', process.env.STUB_ORIGIN, 'rev-parse', 'stage'], { encoding: 'utf8' }).stdout.trim();",
  "  const desc = c.bound === false ? 'PASS' : 'PASS pr=' + pr + ' base=' + (c.branch ?? 'stage') + '@' + (c.base ?? tip);",
  "  out(c === 'none' ? [] : [{ context: 'dodd/council', state: c.state, description: desc, creator: { login: c.login, id: c.id ?? 1001 } }]);",
  '}',
  // the council identity lookups: apps/<slug> and users/<login> (state.apps / state.users override the default app)
  "if (args[0] === 'api' && /^apps\\//.test(args[1])) {",
  "  const slug = args[1].slice(5);",
  "  const a = st.apps?.[slug] ?? (slug === 'coordinator-app' ? { id: 9001 } : null);",
  "  if (!a) { process.stderr.write('HTTP 404\\n'); process.exit(1); }",
  "  out({ id: a.id, slug });",
  '}',
  "if (args[0] === 'api' && /^users\\//.test(args[1])) {",
  "  const login = decodeURIComponent(args[1].slice(6));",
  "  const u = st.users?.[login] ?? (login === 'coordinator-app[bot]' ? { id: 1001, type: 'Bot' } : null);",
  "  if (!u) { process.stderr.write('HTTP 404\\n'); process.exit(1); }",
  "  out({ login, id: u.id, type: u.type });",
  '}',
  "if (args[0] === 'api' && /\\/compare\\/[0-9a-f]{40}\\.\\.\\.[0-9a-f]{40}/.test(args[1])) {",
  "  const [a, b] = /\\/compare\\/([0-9a-f]{40})\\.\\.\\.([0-9a-f]{40})/.exec(args[1]).slice(1);",
  "  const anc = a === b || spawnSync('git', ['--git-dir', process.env.STUB_ORIGIN, 'merge-base', '--is-ancestor', a, b]).status === 0;",
  "  out({ status: a === b ? 'identical' : anc ? 'ahead' : 'diverged' });",
  '}',
  "if (args[0] === 'api' && args[1].includes('/workflows/ci.yml/runs?')) {",
  "  const q = new URLSearchParams(args[1].split('?')[1]);",
  "  const sha = q.get('head_sha');",
  '  const s = st.runs[sha];',
  '  if (!s) out({ workflow_runs: [] });',
  "  out({ workflow_runs: [{ id: 7, run_attempt: 1, path: '.github/workflows/ci.yml', event: 'push', head_branch: q.get('branch'), head_sha: sha,",
  "    status: s === 'success' || s === 'failure' ? 'completed' : s, conclusion: s === 'success' || s === 'failure' ? s : null, html_url: 'https://ci.example/7' }] });",
  '}',
  "if (args[0] === 'api' && args[1].endsWith('/runs/7/attempts/1/jobs')) {",
  "  const calls = fs.readFileSync(process.env.STUB_LOG, 'utf8').trim().split('\\n').map(JSON.parse);",
  "  const last = calls.filter((c) => c[0] === 'api' && c[1].includes('/workflows/ci.yml/runs?')).pop();",
  "  const sha = new URLSearchParams(last[1].split('?')[1]).get('head_sha');",
  // STUB_RACE: stage moves on origin during land's last check, before its push.
  "  if (process.env.STUB_RACE) {",
  "    const o = ['--git-dir', process.env.STUB_ORIGIN];",
  "    const race = spawnSync('git', [...o, 'commit-tree', 'stage^{tree}', '-p', 'stage', '-m', 'race'], { encoding: 'utf8' }).stdout.trim();",
  "    spawnSync('git', [...o, 'update-ref', 'refs/heads/stage', race]);",
  "  }",
  "  out({ jobs: [{ name: 'checks', head_sha: sha, status: 'completed', conclusion: 'success', steps: [{ name: 'Run node ok.mjs', status: 'completed', conclusion: 'success' }, { name: 'Run node ok2.mjs', status: 'completed', conclusion: 'success' }] }] });",
  '}',
  "process.stderr.write('unexpected gh call\\n'); process.exit(1);",
].join('\n'));

const gh = { prs: {}, runs: {} };
const CI_YML = 'jobs:\n  checks:\n    steps:\n      - run: pnpm install --frozen-lockfile\n      - run: node ok.mjs\n      - run: node ok2.mjs\n';
const saveGh = () => fs.writeFileSync(state, JSON.stringify(gh));
const trainEnv = (extra, ...args) => {
  const r = spawnSync(process.execPath, [TRAIN, ...args, '--dir', dir, '--repo', 'o/r'], {
    encoding: 'utf8', timeout: 120_000,
    env: { ...gitEnv, DODD_GH_BIN: stub, STUB_LOG: log, STUB_STATE: state, STUB_ORIGIN: origin, DODD_TRAIN_POLL_MS: '1', GH_TOKEN: '', DODD_GH_ACCOUNTS: '', DODD_COUNCIL_APP_ID: '9001', DODD_COUNCIL_APP_BOT: 'coordinator-app[bot]', DODD_COUNCIL_APP_BOT_ID: '1001', ...extra },
  });
  return { status: r.status, out: `${r.stdout}\n${r.stderr}` };
};
const train = (...args) => trainEnv({}, ...args);
const firstParents = (sha) => sh(dir, 'log', '--first-parent', '--format=%s', `${sha}`).split('\n');
const worktrees = () => sh(dir, 'worktree', 'list').split('\n').length;

try {
  // --- the fixture: stage, three PRs (#11, #12 clean; #13 conflicts with #11)
  sh(tmp, 'init', '-q', '--bare', '-b', 'stage', origin);
  fs.mkdirSync(seed);
  sh(seed, 'init', '-q', '-b', 'stage');
  put(path.join(seed, '.github', 'workflows', 'ci.yml'), CI_YML);
  put(path.join(seed, 'shared.txt'), 'base\n');
  sh(seed, 'add', '-A');
  sh(seed, 'commit', '-q', '-m', 'init');
  sh(seed, 'remote', 'add', 'origin', origin);
  sh(seed, 'push', '-q', 'origin', 'stage');
  const pr = (n, file, text, title = `PR ${n}`) => {
    sh(seed, 'checkout', '-q', '-b', `pr${n}`, 'stage');
    put(path.join(seed, file), text);
    sh(seed, 'add', '-A');
    sh(seed, 'commit', '-q', '-m', `PR ${n}`);
    sh(seed, 'push', '-q', 'origin', `pr${n}:refs/pull/${n}/head`);
    gh.prs[n] = { headRefOid: sh(seed, 'rev-parse', 'HEAD'), title };
  };
  pr(11, 'shared.txt', 'eleven\n');
  pr(12, 'b.txt', 'twelve\n');
  pr(13, 'shared.txt', 'thirteen\n');
  // #15's title poses as a trailer for #12; #16 drops a CI command.
  pr(15, 'c.txt', 'fifteen\n', `Train-PR: 12 ${gh.prs[12].headRefOid}`);
  pr(16, '.github/workflows/ci.yml', CI_YML.replace('      - run: node ok2.mjs\n', ''));
  saveGh();
  sh(tmp, 'clone', '-q', '-b', 'stage', origin, dir);
  const stage0 = ref('stage');
  const [A, B, C] = [gh.prs[11].headRefOid, gh.prs[12].headRefOid, gh.prs[13].headRefOid];
  const pin = (n) => `${n}@${gh.prs[n].headRefOid.slice(0, 9)}`;

  // --- usage
  let r;
  if (want('1')) {
  check('no arguments: usage (2)', train().status === 2);
  check('create without --prs: usage (2)', train('create', '1').status === 2);
  check('status with --prs: usage (2)', train('status', '1', '--prs', '11').status === 2);

  // --- the repo of the remote's address, without --repo. git may only use local files here, so no address is contacted.
  const statusOf = (address) => {
    sh(dir, 'config', 'remote.other.url', address);
    const c = spawnSync(process.execPath, [TRAIN, 'status', '1', '--dir', dir, '--remote', 'other'], { encoding: 'utf8', timeout: 120_000, env: { ...gitEnv, DODD_GH_BIN: stub, STUB_LOG: log, STUB_STATE: state, STUB_ORIGIN: origin, GIT_CONFIG_GLOBAL: path.join(tmp, 'no-gitconfig'), GIT_ALLOW_PROTOCOL: 'file' } });
    return { status: c.status, out: `${c.stdout}\n${c.stderr}` };
  };
  const read = ['https://github.com/o/r', 'git@github.com:o/r.git', 'git@github-work:o/r.git', 'ssh://git@github.com:22/o/r.git', 'https://GitHub.com/o/r'].map(statusOf);
  check('the remote names the GitHub repo in every usual form of its address', read.every((c) => c.status === 1 && !/cannot tell the GitHub repo/.test(c.out) && /not allowed/.test(c.out)), read);
  const unread = ['https://notgithub.com/o/r', 'https://example.org/github.com/o/r', origin].map(statusOf);
  check('another host and a local folder name no GitHub repo: refused', unread.every((c) => c.status === 1 && /cannot tell the GitHub repo/.test(c.out)), unread);
  sh(dir, 'config', '--remove-section', 'remote.other');

  // --- create
  r = train('create', '1', '--prs', `11@${A.slice(0, 9)},12`);
  check('create needs every PR pinned', r.status === 1 && /pin every PR/.test(r.out) && /12@<sha>/.test(r.out) && !ref('train/1'), r);
  r = train('create', '1', '--prs', `11@${A.slice(0, 9)},${pin(12)}`, '--dry-run');
  check('create --dry-run pushes nothing', r.status === 0 && /dry run/.test(r.out) && !ref('train/1'), r);
  r = train('create', '1', '--prs', `11@${A.slice(0, 9)},${pin(12)}`);
  const t1 = ref('train/1');
  check('create pushes train/1', r.status === 0 && !!t1, r);
  check('the train is stage + #11 + #12, in order',
    firstParents(t1).join('|') === `Merge #12 (${B.slice(0, 12)}) into train/1|Merge #11 (${A.slice(0, 12)}) into train/1|init`, firstParents(t1));
  const t1Log = sh(dir, 'log', '--first-parent', '--format=%P%x09%B%x00', t1, '-n', '2');
  check('both merges are two-parent commits naming their PR and pinned SHA',
    t1Log.includes(`Train-PR: 12 ${B}`) && t1Log.includes(`Train-PR: 11 ${A}`) &&
    sh(dir, 'rev-parse', `${t1}^2`) === B && sh(dir, 'rev-parse', `${t1}^1^2`) === A && sh(dir, 'rev-parse', `${t1}^1^1`) === stage0, t1Log);
  check('the checkout is untouched and the temp worktree is gone',
    sh(dir, 'rev-parse', 'HEAD') === stage0 && sh(dir, 'status', '--porcelain') === '' && worktrees() === 1);
  r = train('create', '1', '--prs', pin(11));
  check('create of an existing train is refused', r.status === 1 && /exists/.test(r.out) && ref('train/1') === t1, r);
  r = train('create', '2', '--prs', '11@0000000');
  check('a pin that is not the PR head is refused', r.status === 1 && /moved since it was pinned/.test(r.out) && !ref('train/2'), r);
  r = train('create', '3', '--prs', `${pin(11)},${pin(13)}`);
  check('a conflicting PR is refused by number, nothing pushed, no worktree left',
    r.status === 1 && /PR #13 conflicts/.test(r.out) && !ref('train/3') && worktrees() === 1, r);
  gh.prs[14] = { headRefOid: A, title: 'closed', state: 'CLOSED' };
  saveGh();
  r = train('create', '4', '--prs', pin(14));
  check('a closed PR is refused', r.status === 1 && /#14 is closed/.test(r.out), r);
  }

  // --- status, land refusals, drop, and land
  if (want('2')) {
  if (!ref('train/1')) train('create', '1', '--prs', `11@${A.slice(0, 9)},${pin(12)}`);
  const t1 = ref('train/1');
  r = train('status', '1');
  check('status with no run: 3, names members and base', r.status === 3 && /no ci run yet/.test(r.out) && /#11@/.test(r.out) && /still there/.test(r.out), r);
  gh.runs[t1] = 'in_progress';
  saveGh();
  check('status while running: 3', train('status', '1').status === 3);
  gh.runs[t1] = 'failure';
  saveGh();
  check('status after a failure: 1', train('status', '1').status === 1);

  // --- land refusals
  r = train('land', '1');
  check('land without a passed run is refused, stage unchanged', r.status === 1 && /no passed full ci run/.test(r.out) && ref('stage') === stage0, r);
  gh.runs[t1] = 'success';
  saveGh();
  check('status after a pass: 0', train('status', '1').status === 0);
  put(path.join(seed, 'other.txt'), 'x\n');
  sh(seed, 'checkout', '-q', 'stage');
  sh(seed, 'add', '-A');
  sh(seed, 'commit', '-q', '-m', 'stage moved');
  sh(seed, 'push', '-q', 'origin', 'stage');
  const stage1 = ref('stage');
  r = train('land', '1');
  check('land after stage moved is refused with the rebuild command',
    r.status === 1 && /moved since train\/1 was built/.test(r.out) && r.out.includes(`create 1 --replace --prs 11@${A.slice(0, 12)},12@${B.slice(0, 12)}`) && ref('stage') === stage1, r);
  r = train('create', '1', '--replace', '--prs', `11@${A.slice(0, 12)},12@${B.slice(0, 12)}`);
  const t1b = ref('train/1');
  check('create --replace rebuilds on the new stage', r.status === 0 && t1b !== t1 && sh(dir, 'rev-parse', `${t1b}^1^1`) === stage1, r);

  // --- drop
  r = train('drop', '1', '12');
  const t1c = ref('train/1');
  check('drop rebuilds without the PR', r.status === 0 && t1c !== t1b && sh(dir, 'rev-parse', `${t1c}^2`) === A && sh(dir, 'rev-parse', `${t1c}^1`) === stage1, r);
  r = train('drop', '1', '99');
  check('drop of a non-member is refused', r.status === 1 && /not in train\/1/.test(r.out), r);
  r = train('land', '1');
  check('land of the rebuilt train waits for its own CI', r.status === 1 && /no passed full ci run/.test(r.out), r);
  gh.runs[t1c] = 'success';
  gh.prs[11].headRefOid = B;
  saveGh();
  r = train('status', '1');
  check('status reports a member that moved: 1', r.status === 1 && /members: PR #11 head is/.test(r.out), r);
  r = train('land', '1');
  check('land refuses when a member PR moved', r.status === 1 && /#11 head is/.test(r.out) && ref('stage') === stage1, r);
  gh.prs[11].headRefOid = A;
  saveGh();

  // --- land needs the council bar of the merge queue on every member's pinned head
  const refuseCouncil = (name, council, botId, re) => {
    gh.council = council;
    saveGh();
    r = trainEnv({ DODD_COUNCIL_APP_BOT_ID: botId ?? '' }, 'land', '1');
    check(`land refuses: ${name}`, r.status === 1 && re.test(r.out) && ref('stage') === stage1 && ref('train/1') === t1c, r);
  };
  const OTHER_BASE = 'f'.repeat(40);
  refuseCouncil('a member with no dodd/council status', { [A]: 'none' }, '1001', /#11 has no dodd\/council status/);
  refuseCouncil('a council FIX', { [A]: { state: 'failure', login: 'coordinator' } }, '1001', /#11 council is failure/);
  refuseCouncil('a PASS posted by a user that is not the council app (same login, other id)', { [A]: { state: 'success', login: 'coordinator', id: 777 } }, '1001', /posted by coordinator \(id 777\), who is not the council app \(1001\)/);
  refuseCouncil('a PASS posted by github-actions[bot], even when its id is the app\'s', { [A]: { state: 'success', login: 'github-actions[bot]', id: 1001 } }, '1001', /posted by github-actions\[bot\]/);
  refuseCouncil('no council app bot id configured (nobody is trusted)', {}, null, /no council app bot id is configured/);
  refuseCouncil('a bot id that is not a number (a login) is no configuration', {}, 'council-app[bot]', /no council app bot id is configured/);
  // the identity must be real: another app's id with the authoring agents' bot id is refused
  gh.apps = { 'dodd-agent': { id: 4242 } };
  gh.users = { 'dodd-agent[bot]': { id: 369341635, type: 'Bot' } };
  gh.council = {};
  saveGh();
  r = trainEnv({ DODD_COUNCIL_APP_ID: '7777', DODD_COUNCIL_APP_BOT: 'dodd-agent[bot]', DODD_COUNCIL_APP_BOT_ID: '369341635' }, 'land', '1');
  check('land refuses an app id that is not the id of the app named by the bot (the authoring agents\' bot with another app id)', r.status === 1 && /the app dodd-agent has id 4242, not the configured DODD_COUNCIL_APP_ID 7777/.test(r.out) && ref('stage') === stage1, r);
  r = trainEnv({ DODD_COUNCIL_APP_ID: '4242', DODD_COUNCIL_AUTHOR_APP_ID: '4242', DODD_COUNCIL_APP_BOT: 'dodd-agent[bot]', DODD_COUNCIL_APP_BOT_ID: '369341635' }, 'land', '1');
  check('land refuses the authoring app itself', r.status === 1 && /authoring agents' app/.test(r.out) && ref('stage') === stage1, r);
  delete gh.apps;
  delete gh.users;
  saveGh();
  r = trainEnv({ DODD_COUNCIL_APP_ID: '' }, 'land', '1');
  check('land refuses without a council app id', r.status === 1 && /no council app is configured \(DODD_COUNCIL_APP_ID/.test(r.out) && ref('stage') === stage1, r);
  refuseCouncil('a PASS given to another PR (copied onto this head)', { [A]: { state: 'success', login: 'coordinator', pr: 99 } }, '1001', /given to PR #99, not #11/);
  refuseCouncil('a PASS given against another branch than stage', { [A]: { state: 'success', login: 'coordinator', branch: 'feat/lower' } }, '1001', /given against feat\/lower, not stage/);
  refuseCouncil('a PASS with no binding', { [A]: { state: 'success', login: 'coordinator', bound: false } }, '1001', /not bound to a PR and base/);
  refuseCouncil('a PASS whose base is not in the history of stage', { [A]: { state: 'success', login: 'coordinator', base: OTHER_BASE } }, '1001', /not in the history of stage/);
  // the council app is the machine's configuration: nothing in the repository or a PR widens it
  gh.council = { [A]: { state: 'success', login: 'coordinator', id: 777 } };
  saveGh();
  r = trainEnv({ COUNCIL_STATUS_POSTERS: '777' }, 'land', '1');
  check('an old COUNCIL_STATUS_POSTERS value changes nothing: id 777 stays untrusted', r.status === 1 && /id 777\), who is not the council app/.test(r.out) && ref('stage') === stage1, r);
  gh.council = {};
  saveGh();
  r = train('land', '1', '--no-council-check', '--dry-run');
  check('--no-council-check no longer exists: usage error, nothing lands', r.status === 2 && /unknown|usage/i.test(r.out) && ref('stage') === stage1, r);

  // --- land
  // A post-merge hook that changes the landing commit: the final tree check refuses it.
  const hook = path.join(dir, '.git', 'hooks', 'post-merge');
  // Only the landing merge ("Merge train/..."), not the rebuild's member merges.
  put(hook, '#!/bin/sh\ncase "$(git log -1 --format=%s)" in "Merge train/"*) echo drift > drift.txt && git add drift.txt && git update-ref HEAD "$(git commit-tree "$(git write-tree)" -p HEAD^1 -p HEAD^2 -m drift)";; esac\n');
  fs.chmodSync(hook, 0o755);
  r = train('land', '1');
  fs.rmSync(hook);
  check('land refuses a landing merge whose tree is not the train head\'s', r.status === 1 && /does not have the train's tree/.test(r.out) && ref('stage') === stage1 && ref('train/1') === t1c, r);
  r = train('land', '1', '--dry-run');
  check('land --dry-run pushes nothing', r.status === 0 && /dry run/.test(r.out) && ref('stage') === stage1 && ref('train/1') === t1c, r);
  r = train('land', '1');
  const landed = ref('stage');
  check('land: stage is a merge commit of the old stage and the train, same tree',
    r.status === 0 && sh(dir, 'rev-parse', `${landed}^1`) === stage1 && sh(dir, 'rev-parse', `${landed}^2`) === t1c &&
    sh(dir, 'rev-parse', `${landed}^{tree}`) === sh(dir, 'rev-parse', `${t1c}^{tree}`) && /^Merge train\/1: #11/.test(sh(dir, 'log', '-1', '--format=%s', landed)), r);
  check('land deletes the train branch and reports the PRs merged', !ref('train/1') && /all merged: #11/.test(r.out), r);
  gh.prs[11].state = 'OPEN';
  saveGh();
  r = train('create', '5', '--prs', pin(11));
  check('a PR already in stage is refused', r.status === 1 && /already in stage/.test(r.out) && !ref('train/5'), r);
  delete gh.prs[11].state;
  }

  // --- forged and hand-changed trains
  if (want('3')) {
  const stageBase = ref('stage');
  r = train('create', '7', '--prs', pin(15));
  r = train('status', '7');
  check('a PR title that looks like a trailer is not read as one', /#15@/.test(r.out) && !/#12@/.test(r.out), r);
  check('passedPushChecks: an empty command list is never a pass', passedPushChecks({ repo: 'o/r', branch: 'train/7', sha: ref('train/7'), commands: [], env: {} }) === false);
  train('drop', '7', '15');
  r = train('create', '8', '--prs', pin(12));
  const hand = path.join(tmp, 'hand');
  sh(tmp, 'clone', '-q', '-b', 'train/8', origin, hand);
  put(path.join(hand, 'sneaked.txt'), 'x\n');
  sh(hand, 'add', '-A');
  sh(hand, 'commit', '-q', '--amend', '--no-edit');
  sh(hand, 'push', '-q', '--force', 'origin', 'HEAD:train/8');
  gh.runs[ref('train/8')] = 'success';
  saveGh();
  r = train('land', '8');
  check('land refuses a train changed by hand (a rebuild gives another tree)', r.status === 1 && /changed by hand/.test(r.out) && ref('stage') === stageBase, r);
  // The fixture identity (gitEnv): a hosted CI runner has no git user.
  const forged = execFileSync('git', ['--git-dir', origin, 'commit-tree', `${A}^{tree}`, '-p', stageBase, '-p', A, '-m', `Merge #12 (x) into train/9\n\nTrain-PR: 12 ${B}`], { encoding: 'utf8', env: gitEnv }).trim();
  execFileSync('git', ['--git-dir', origin, 'update-ref', 'refs/heads/train/9', forged], { env: gitEnv });
  r = train('status', '9');
  check('a trailer naming a commit the merge does not merge is refused', r.status === 1 && /does not merge that commit/.test(r.out), r);
  r = train('create', '10', '--prs', pin(16));
  gh.runs[ref('train/10')] = 'success';
  saveGh();
  r = train('land', '10', '--dry-run');
  check('land names the CI commands a train removes', r.status === 0 && /removes 1 CI command/.test(r.out) && /- node ok2\.mjs/.test(r.out), r);
  }

  // --- drop the last member deletes the train
  if (want('1')) {
  r = train('create', '6', '--prs', pin(12));
  check('create 6', r.status === 0 && !!ref('train/6'), r);
  gh.runs[ref('train/6')] = 'success';
  saveGh();
  const beforeRace = ref('stage');
  r = trainEnv({ STUB_RACE: '1' }, 'land', '6');
  const raced = ref('stage');
  check('land when stage moves between its checks and its push: refused by the lease, nothing landed',
    r.status === 1 && /moved while train\/6 was landing/.test(r.out) && raced !== beforeRace &&
    execFileSync('git', ['--git-dir', origin, 'log', '-1', '--format=%s', raced], { encoding: 'utf8' }).trim() === 'race' && ref('train/6') !== null, r);
  r = train('drop', '6', '12');
  check('dropping the last member deletes the train', r.status === 0 && !ref('train/6'), r);
  check('no temp worktree is left behind', worktrees() === 1);
  }
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(`train selftest: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
