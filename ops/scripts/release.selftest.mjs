#!/usr/bin/env node
// Self-test for the stage -> main release flow: release.mjs --prepare / --finish
// against temp repos (a bare origin with main and stage), a stub gh (DODD_GH_BIN)
// that records each call, and the refusal paths; plus lib/release-flow.mjs and
// the CI gate release-pr-check.mjs. Nothing reaches GitHub.
//
//   node ops/scripts/release.selftest.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';
import { blockingReleasePr, ciState, describeReleaseLock, doctorReleaseEvidence, gitIn, prodBlockers, releaseLockName, releaseLockVerdict, releaseMerge, releasePrBody, releasePrProblems, waitForCi, evidence } from './lib/release-flow.mjs';
import { scanOutward } from './lib/leak-rules.mjs';
import { flipLink, prepareVersion, versionInfo, writeState } from './lib/versions.mjs';
import { yamlLib } from './lib/migrations.mjs';
import { parseCiCommands } from './lib/ci-commands.mjs';
import { sections } from './lib/changelog.mjs';
import { fetchTags } from './lib/releases.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RELEASE = path.join(HERE, 'release.mjs');
const GATE = path.join(HERE, 'release-pr-check.mjs');

/**
 * Why a workflow could run on a machine other than a GitHub-hosted runner, job by job (a public repo must
 * never send a fork's PR to our machines). Anything but one hosted label, or `matrix.os` with every value
 * hosted, is a problem; so is a called workflow (`uses:`) outside this folder, which nothing here reads.
 */
function runnerProblems(text) {
  const HOSTED = ['ubuntu-latest', 'macos-latest', 'macos-15-intel', 'windows-latest'];
  const problems = [];
  if (/vars\.[A-Z_]*RUNNER/.test(text)) problems.push('reads a runner variable');
  if (/\r(?!\n)|[\x85\u2028\u2029]/.test(text)) problems.push('a line break other than a line feed');
  // Keys of a matrix are looked up without regard to case.
  const osOf = (m) => Object.entries(m ?? {}).filter(([k]) => /^os$/i.test(k)).map(([, v]) => v);
  const jobs = Object.entries(yamlLib(path.join(HERE, '..', '..')).parse(text, { merge: true })?.jobs ?? {});
  if (!jobs.length) problems.push('no jobs');
  for (const [name, job] of jobs) {
    const on = job?.['runs-on'];
    if (HOSTED.includes(on) || (on === undefined && /^\.\/\.github\/workflows\/[^/]+$/.test(job?.uses))) continue;
    const matrix = job?.strategy?.matrix ?? {};
    const include = matrix.include ?? [];
    const os = on === '${{ matrix.os }}' && Array.isArray(include) ? [...osOf(matrix).flat(), ...include.flatMap(osOf)] : [];
    if (!os.length || !os.every((o) => HOSTED.includes(o))) problems.push(`${name}: runs-on ${JSON.stringify(on)}, os ${JSON.stringify(os)}`);
  }
  return problems;
}

const partArg = process.argv.includes('--part') ? process.argv[process.argv.indexOf('--part') + 1] : null;
if (!partArg) {
  const self = fileURLToPath(import.meta.url);
  const runs = await Promise.all(['1', '2', '3', '4', '5'].map((p) => new Promise((resolve) => {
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
    const m = /^(\d+)\/(\d+) release checks passed$/.exec(lines.at(-1) ?? '');
    if (m) { totalPassed += Number(m[1]); totalFailed += Number(m[2]) - Number(m[1]); lines.pop(); }
    else if (r.code !== 0) totalFailed += 1;
    if (lines.length && lines.some(Boolean)) console.log(lines.join('\n'));
    if (r.err) process.stderr.write(r.err);
  }
  console.log(`${totalPassed}/${totalPassed + totalFailed} release checks passed`);
  process.exit(totalFailed || runs.some((r) => r.code !== 0) ? 1 : 0);
}
const want = (p) => partArg === 'all' || partArg === p;

if (want('1')) await import('./release-packs.selftest.mjs');
if (want('3')) await import('./release-checks.selftest.mjs');

let passed = 0;
let failed = 0;
const check = (name, cond, detail = '') => {
  if (cond) passed++;
  else {
    failed++;
    console.log(`FAIL ${name}${detail ? `\n     ${typeof detail === 'string' ? detail.slice(0, 1500) : JSON.stringify(detail)}` : ''}`);
  }
};

// ---------------------------------------------------------------- pure parts

if (want('1')) {
check('gate: stage + "Release 1.2.3" into main passes', releasePrProblems({ baseRef: 'main', headRef: 'stage', headRepo: 'o/r', repo: 'o/r', title: 'Release 1.2.3' }).length === 0);
check('gate: a feature branch into main fails', releasePrProblems({ baseRef: 'main', headRef: 'feat/x', headRepo: 'o/r', repo: 'o/r', title: 'Release 1.2.3' }).some((p) => /only stage merges into main/.test(p)));
check('gate: a wrong title fails', releasePrProblems({ baseRef: 'main', headRef: 'stage', headRepo: 'o/r', repo: 'o/r', title: 'Release 1.2' }).some((p) => /not "Release x.y.z"/.test(p)));
check('gate: a title with extra words fails', releasePrProblems({ baseRef: 'main', headRef: 'stage', repo: 'o/r', title: 'Release 1.2.3 and more' }).length === 1);
check('gate: stage from a fork fails', releasePrProblems({ baseRef: 'main', headRef: 'stage', headRepo: 'fork/r', repo: 'o/r', title: 'Release 1.2.3' }).some((p) => /fork\/r/.test(p)));
check('gate: a PR into stage is not checked', releasePrProblems({ baseRef: 'stage', headRef: 'feat/x', title: 'anything' }).length === 0);

const gate = (env) => spawnSync(process.execPath, [GATE], { encoding: 'utf8', env: { ...process.env, ...env } });
const g1 = gate({ BASE_REF: 'main', HEAD_REF: 'stage', HEAD_REPO: 'o/r', REPO: 'o/r', TITLE: 'Release 0.22.0' });
check('release-pr-check.mjs: a release PR exits 0', g1.status === 0, g1.stdout + g1.stderr);
const g2 = gate({ BASE_REF: 'main', HEAD_REF: 'feat/y', HEAD_REPO: 'o/r', REPO: 'o/r', TITLE: 'Add y' });
check('release-pr-check.mjs: a feature PR into main exits 1 and says why', g2.status === 1 && /only stage merges into main/.test(g2.stdout) && /Release x\.y\.z/.test(g2.stdout), g2.stdout);
const g3 = gate({ BASE_REF: 'stage', HEAD_REF: 'feat/y', TITLE: 'Add y' });
check('release-pr-check.mjs: a PR into stage exits 0', g3.status === 0, g3.stdout);

check('ciState: none, running, failed, passed', ciState([]) === 'missing' && ciState([{ name: 'ci', status: 'in_progress' }]) === 'running' &&
  ciState([{ name: 'ci', status: 'completed', conclusion: 'failure' }]) === 'failed' && ciState([{ name: 'ci', status: 'completed', conclusion: 'success' }, { name: 'release-pr', status: 'completed', conclusion: 'failure' }]) === 'passed');
// The cost rules in ci.yml (docs/maintenance.md, "CI cost and the runner"). release.mjs waits for the
// "ci" workflow, where a skipped job leaves the workflow green; these keep the run it waits for alive.
{
  const ci = fs.readFileSync(path.join(HERE, '..', '..', '.github', 'workflows', 'ci.yml'), 'utf8');
  const macos = ci.slice(ci.indexOf('\n  macos:'));
  check('ci.yml: macOS runs only for the release PR, pushes to main and workflow_dispatch',
    /workflow_dispatch:/.test(ci) && /if: >-[\s\S]*workflow_dispatch[\s\S]*refs\/heads\/main[\s\S]*base\.ref == 'main'[\s\S]*head\.ref == 'stage'/.test(macos) && !/refs\/heads\/stage/.test(macos), macos.slice(0, 500));
  // GitHub-hosted runners only: every Linux job names ubuntu-latest, and no workflow reads a runner
  // variable or names a self-hosted runner (a public repo must never send a fork's PR to our machines).
  const jobRunner = (name) => (ci.split(`\n  ${name}:\n`)[1] ?? '').split(/\n  [\w-]+:\n/)[0].match(/runs-on: (.+)/)?.[1];
  const workflows = fs.readdirSync(path.join(HERE, '..', '..', '.github', 'workflows')).filter((f) => /\.ya?ml$/.test(f));
  const linuxJobs = ['checks', 'checks-scripts', 'checks-dashboard', 'checks-dashboard-2', 'checks-dashboard-scripts', ...[1, 2, 3, 4, 5, 6].map((n) => `dashboard-e2e-${n}`), 'dashboard-e2e', 'changes', 'ci-summary'];
  check('ci.yml: the self-test jobs, the browser job and the short jobs run on ubuntu-latest',
    linuxJobs.every((j) => jobRunner(j) === 'ubuntu-latest') && (ci.match(/runs-on: ubuntu-latest$/gm) ?? []).length === linuxJobs.length);
  // The guard reads each job on its own; it is checked on workflows it must refuse first.
  const bad = {
    'a lone CR': 'jobs:\n  a:\n    runs-on: ubuntu-latest # x\r  b:\r    runs-on: build-box\n',
    'a line separator': 'jobs:\n  a:\n    runs-on: ubuntu-latest\n  # x\u2028  b:\u2028    runs-on: build-box\n',
    'an include OS': 'jobs:\n  a:\n    strategy:\n      matrix:\n        os: [ubuntu-latest]\n        include:\n          - OS: build-box\n    runs-on: ${{ matrix.os }}\n',
    'a merged include os': 'jobs:\n  a:\n    strategy:\n      matrix:\n        os: [ubuntu-latest]\n        include:\n          - <<: { os: build-box }\n    runs-on: ${{ matrix.os }}\n',
    'a workflow of another repository': 'jobs:\n  a:\n    uses: o/r/.github/workflows/x.yml@main\n',
    'a block-list os': 'jobs:\n  a:\n    strategy:\n      matrix:\n        os:\n          - ubuntu-latest\n          - build-box\n    runs-on: ${{ matrix.os }}\n',
    'a flow-list os': 'jobs:\n  a:\n    strategy:\n      matrix:\n        os: [ubuntu-latest, build-box]\n    runs-on: ${{ matrix.os }}\n',
    'runs-on as a group': 'jobs:\n  a:\n    runs-on:\n      group: ours\n',
    'runs-on as labels': 'jobs:\n  a:\n    runs-on:\n      labels: [linux, big]\n',
    'runs-on as a list': 'jobs:\n  a:\n    runs-on: [ubuntu-latest, gpu]\n',
    'os of another job': 'jobs:\n  a:\n    strategy:\n      matrix:\n        os: [ubuntu-latest]\n    runs-on: ${{ matrix.os }}\n  b:\n    runs-on: ${{ matrix.os }}\n',
    'another expression': 'jobs:\n  a:\n    runs-on: ${{ vars.WHERE }}\n',
    'a runner variable': 'jobs:\n  a:\n    runs-on: ubuntu-latest\n    env:\n      X: ${{ vars.MY_RUNNER }}\n',
    'no runs-on': 'jobs:\n  a:\n    steps: []\n',
    'no jobs at all': 'on: push\n',
    'an include flow mapping': 'jobs:\n  a:\n    strategy:\n      matrix:\n        include:\n          - { os: build-box }\n    runs-on: ${{ matrix.os }}\n',
    'an inline include': 'jobs:\n  a:\n    strategy:\n      matrix:\n        include: ${{ fromJSON(needs.x.outputs.m) }}\n    runs-on: ${{ matrix.os }}\n',
    'an expression os': 'jobs:\n  a:\n    strategy:\n      matrix:\n        os: ${{ fromJSON(needs.x.outputs.os) }}\n    runs-on: ${{ matrix.os }}\n',
  };
  const missed = Object.entries(bad).filter(([, wf]) => !runnerProblems(wf).length).map(([k]) => k);
  check('runnerProblems refuses every non-hosted shape', !missed.length, missed.join(', '));
  const goodWf = 'jobs:\n  a:\n    runs-on: ubuntu-latest\n  b:\n    strategy:\n      matrix:\n        include:\n          - platform: w\n            os: windows-latest\n          - os: \'macos-latest\'\n    runs-on: ${{ matrix.os }}\n  c:\n    uses: ./.github/workflows/x.yml\n';
  check('runnerProblems accepts hosted labels, a hosted matrix and a called workflow', !runnerProblems(goodWf).length, runnerProblems(goodWf));
  const found = workflows.flatMap((f) => runnerProblems(fs.readFileSync(path.join(HERE, '..', '..', '.github', 'workflows', f), 'utf8')).map((p) => `${f}: ${p}`));
  check('workflows: no self-hosted runner and no runner variable', !found.length, found.join('; '));
  const ciJobs = [...ci.matchAll(/\n  ([\w-]+):\n/g)].map((m) => m[1]).filter((j) => !['push', 'pull_request', 'workflow_dispatch'].includes(j));
  const jobCommands = (name) => parseCiCommands((ci.split(`\n  ${name}:\n`)[1] ?? '').split(/\n  [\w-]+:\n/)[0]);
  check('ci.yml: each replayed command sits in exactly one job, and every self-test job needs the PR classification',
    new Set(parseCiCommands(ci)).size === parseCiCommands(ci).length &&
    ciJobs.filter((j) => jobCommands(j).length).join() === 'checks,checks-scripts,checks-dashboard,checks-dashboard-2,checks-dashboard-scripts' &&
    ['checks', 'checks-scripts', 'checks-dashboard', 'checks-dashboard-2', 'checks-dashboard-scripts'].every((j) => ci.includes(`\n  ${j}:\n    needs: changes\n`)), ciJobs.join());
  // Every event classifies; ci-select.mjs selects every group for pushes and manual runs (ci-select.selftest).
  check('ci.yml: the changes job runs on every event, through ci-select.mjs',
    /\n  changes:\n    name: leak-scan\n    runs-on:/.test(ci) && /\n {12}node ops\/scripts\/ci-select\.mjs\n/.test(ci));
  check('ci.yml: PR checks require successful code classification',
    /needs\.changes\.result == 'success' && needs\.changes\.outputs\.code == 'true'/.test(ci));
}
{
  const answers = ['[]', '[{"name":"ci","status":"queued"}]', '[{"name":"ci","status":"completed","conclusion":"success","url":"u"}]'];
  let i = 0;
  const run = () => ({ status: 0, stdout: answers[Math.min(i++, answers.length - 1)], stderr: '' });
  const logs = [];
  const r = waitForCi({ repo: 'o/r', sha: 'abcdef1234', run, sleep: () => {}, log: (l) => logs.push(l), intervalMs: 0 });
  check('waitForCi: waits through missing and running to passed', r.state === 'passed' && i === 3 && logs.length === 2, { r, logs });
  let t = 0;
  const slow = waitForCi({ repo: 'o/r', sha: 'abcdef1234', run: () => ({ status: 0, stdout: '[]', stderr: '' }), sleep: () => (t += 10), now: () => t, timeoutMs: 30, intervalMs: 10 });
  check('waitForCi: times out when no run appears', slow.state === 'timeout' && slow.last === 'missing', slow);
  const err = waitForCi({ repo: 'o/r', sha: 'abcdef1234', run: () => ({ status: 1, stdout: '', stderr: 'HTTP 401\nmore' }) });
  check('waitForCi: a gh error is returned, not thrown', err.state === 'error' && err.error === 'HTTP 401', err);
}
{
  const body = releasePrBody({ version: '1.2.3', releaseCommit: 'abcdef123456', rows: [evidence('CI', 'ok', 'u'), evidence('smoke', 'skipped', 'a|b')], commits: ['abc1 Add x (#5)'], notes: '- do y', changelog: '### Features\n- x' });
  check('PR body: evidence table, escaped cells, commits, notes, checklist with the finish command',
    /\| CI \| ok \| u \|/.test(body) && body.includes('a\\|b') && body.includes('- abc1 Add x (#5)') && body.includes('## Upgrade notes') &&
    body.includes('Create a merge commit') && body.includes('`node ops/scripts/release.mjs 1.2.3 --finish`'), body);
  check('PR body: no release notes preview unless given', !body.includes('GitHub release notes'));
  const withNotes = releasePrBody({ version: '1.2.3', releaseCommit: 'abcdef123456', rows: [], releaseNotes: 'Summary line.\n\n### Changes\n**Added**\n- X (#5)\n' });
  check('PR body: the release notes preview, folded', withNotes.includes('<details><summary>GitHub release notes (preview') && withNotes.includes('- X (#5)'), withNotes);
}

{
  const render = (row) => releasePrBody({ version: '1.2.3', releaseCommit: 'abcdef123456', rows: [row] });
  const failed = doctorReleaseEvidence({ status: 1, stdout: '  ok    node  v26\n  FAIL  one check: it broke\n  1 failed, 2 warnings\n' });
  check('doctor evidence: a nonzero exit is info, with the summary line and the FAIL lines',
    failed.result === 'info' && failed.detail.startsWith('exit 1: 1 failed, 2 warnings') && failed.detail.includes('FAIL  one check: it broke'), JSON.stringify(failed));
  check('doctor evidence: exit 0 is ok', doctorReleaseEvidence({ status: 0, stdout: '  0 failed, 0 warnings\n' }).result === 'ok');
  const other = render(doctorReleaseEvidence({ status: 1, stdout: 'FAIL  another check: Q:/different/fixture-root is missing\n' }));
  check('PR body: an absolute path in Doctor output still fails the outward scan (nothing redacts it)',
    scanOutward(other, HERE, { env: { LEAK_SCAN_IDENTITY: '0' } }).some((hit) => hit.rule === 'abs-path'));
}

{
  const prs = [{ number: 7, title: 'Release 0.22.1', url: 'u7' }];
  check('blockingReleasePr: another version blocks, the same version does not, none does not',
    blockingReleasePr(prs, '0.23.0')?.number === 7 && blockingReleasePr([{ number: 8, title: 'Release 0.23.0' }], '0.23.0') === null && blockingReleasePr([], '0.23.0') === null);
  check('releaseLockName: owner and name, lower case', releaseLockName('Dodd-Zone/dodd') === 'release-dodd-zone-dodd.json');
  const ctx = (o = {}) => ({ alive: (p) => p === 42, selfPid: 1, tagExists: () => false, prState: () => 'none', ...o });
  const h = (o) => ({ version: '0.22.1', session: 'abcdef1234', pid: 7, phase: 'checks', ...o });
  const v = (holder, o) => releaseLockVerdict(holder, '0.23.0', ctx(o));
  check('lock verdict: a live holder holds, whatever the version', !v(h({ pid: 42 })).stale && !releaseLockVerdict(h({ pid: 42, version: '0.23.0' }), '0.23.0', ctx()).stale && /running now\. If process 42 isn't a release, and none runs on another computer .*, it is safe to delete/.test(v(h({ pid: 42 })).why));
  check('lock verdict: the same session rerunning the same version resumes even with a live pid; another session does not', releaseLockVerdict(h({ pid: 42, version: '0.23.0', session: 'me-123456' }), '0.23.0', ctx({ session: 'me-123456' })).stale && !releaseLockVerdict(h({ pid: 42, version: '0.23.0', session: 'other-1234' }), '0.23.0', ctx({ session: 'me-123456' })).stale);
  check('lock verdict: a dead holder of the same version is a rerun (resume, any phase)', releaseLockVerdict(h({ version: '0.23.0', phase: 'pr-open' }), '0.23.0', ctx()).stale);
  check('lock verdict: a dead holder of another version before its PR is stale', v(h({ phase: 'checks' })).stale && v(h({ phase: 'pushed' })).stale);
  check('lock verdict: phase pr-open holds while its PR is open, or merged and not finished', !v(h({ phase: 'pr-open' }), { prState: () => 'open' }).stale && /--finish first/.test(v(h({ phase: 'pr-open' }), { prState: () => 'merged' }).why) && !v(h({ phase: 'pr-open' }), { prState: () => 'unknown' }).stale);
  check('lock verdict: phase pr-open is freed by a finished release or a closed PR', v(h({ phase: 'pr-open' }), { tagExists: () => true, prState: () => 'merged' }).stale && v(h({ phase: 'pr-open' }), { prState: () => 'closed' }).stale);
  check('lock verdict: an unreadable lock (not being written) is stale', v({ unreadable: true, mtimeMs: 0 }).stale);
  check('describeReleaseLock names version, session and phase', /release 0\.22\.1 by session abcdef12 \(pid 7, phase checks/.test(describeReleaseLock(h({}))));
}
}

// ---------------------------------------------------------------- temp repos

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), `release-selftest-${partArg}-`));
const gitEnv = {
  ...process.env,
  GIT_AUTHOR_NAME: 'Self Test', GIT_AUTHOR_EMAIL: 'selftest@example.com',
  GIT_COMMITTER_NAME: 'Self Test', GIT_COMMITTER_EMAIL: 'selftest@example.com',
  GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0',
};
const sh = (dir, args) => execFileSync('git', args, { cwd: dir, env: gitEnv, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const put = (f, text) => {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, text);
};
// Only the release entry point uses this clock. Git, gh and the CI polls still
// run normally against the fixtures, so no wall-clock threshold can flake.
const clock = path.join(tmp, 'timing-clock.mjs');
put(clock, "let ms = 0;\nObject.defineProperty(performance, 'now', { value: () => (ms += 125) });\n");

const origin = path.join(tmp, 'origin.git');
const seed = path.join(tmp, 'seed');
const work = path.join(tmp, 'work');
spawnSync('git', ['init', '-q', '--bare', '-b', 'main', origin], { env: gitEnv });
fs.mkdirSync(seed);
sh(seed, ['init', '-q', '-b', 'main']);
put(path.join(seed, 'package.json'), '{\n  "name": "fixture",\n  "version": "1.0.0"\n}\n');
put(path.join(seed, 'CHANGELOG.md'), '# Changelog\n\n## Unreleased\n\n- A change.\n\n## 1.0.0 (2026-01-01)\n\n- First.\n');
// Two parallel jobs, as in the real ci.yml: reuse needs each command in some passed job.
put(path.join(seed, '.github', 'workflows', 'ci.yml'), 'jobs:\n  checks:\n    steps:\n      - run: pnpm install --frozen-lockfile\n      - run: node ok.mjs\n  checks-scripts:\n    steps:\n      - run: pnpm install --frozen-lockfile\n      - name: Native modules\n        run: node native.mjs\n      - run: node ok2.mjs\n');
// --finish refuses a release whose workflow does not start on the tag.
put(path.join(seed, '.github', 'workflows', 'release-artifacts.yml'), "on:\n  push:\n    tags: ['v[0-9]+.[0-9]+.[0-9]+']\njobs: {}\n");
put(path.join(seed, 'ok.mjs'), "process.exit(process.env.CHECK_FAIL ? 1 : 0);\n");
put(path.join(seed, 'ok2.mjs'), 'process.exit(0);\n');
const TEMPLATE = '# <name> <version> (<date>)\n\n<One-paragraph summary.>\n\n## What changed\n\n<Details.>\n\n## Upgrade steps\n\n- **Before:** ...\n- **Automatic:** ...\n- **After:** ...\n- **Optional:** ...\n- **Verify:** ...\n';
const unreleasedWith = (steps) => `# Dodd core, unreleased\n\nA summary.\n\n## What changed\n\n- A change, in detail.\n\n## Upgrade steps\n\n${steps}\n`;
put(path.join(seed, 'changelog', '_template.md'), TEMPLATE);
put(path.join(seed, 'changelog', 'unreleased.md'), unreleasedWith('None.'));
sh(seed, ['add', '-A']);
sh(seed, ['commit', '-q', '-m', 'init']);
sh(seed, ['remote', 'add', 'origin', origin]);
sh(seed, ['push', '-q', 'origin', 'main']);
sh(seed, ['push', '-q', 'origin', 'main:stage']);
spawnSync('git', ['clone', '-q', origin, work], { env: gitEnv });

// The gh stub: records argv, the token and any --body-file / --notes-file text.
const stub = path.join(tmp, 'gh-stub.mjs');
const log = path.join(tmp, 'gh-calls.jsonl');
// The GitHub releases as the stub keeps them, by tag, and what the release workflow does (STUB_BUILD:
// "publishes" by default, "red", "going" or "none").
const releasesFile = path.join(tmp, 'gh-releases.json');
const releaseIs = (tag, value) => put(releasesFile, JSON.stringify({ [tag]: value }));
put(stub, [
  "import fs from 'node:fs';",
  "import { execFileSync } from 'node:child_process';",
  'const args = process.argv.slice(2);',
  "const bf = args.indexOf('--body-file');",
  "const body = bf >= 0 && fs.existsSync(args[bf + 1]) ? fs.readFileSync(args[bf + 1], 'utf8') : null;",
  "const nf = args.indexOf('--notes-file');",
  "const notes = nf >= 0 && fs.existsSync(args[nf + 1]) ? fs.readFileSync(args[nf + 1], 'utf8') : null;",
  "fs.appendFileSync(process.env.STUB_LOG, JSON.stringify({ args, token: process.env.GH_TOKEN || null, body, notes }) + '\\n');",
  "const out = (s) => { process.stdout.write(s + '\\n'); process.exit(0); };",
  "const calls = () => fs.readFileSync(process.env.STUB_LOG, 'utf8').trim().split('\\n').map(JSON.parse);",
  "if (args[0] === 'auth') out('tok-selftest-0000');",
  "if (args[0] === 'api' && args[1] === 'user') out(process.env.STUB_LOGIN || 'tester');",
  "if (args[0] === 'api' && args[1].includes('/workflows/ci.yml/runs?')) {",
  "  const query = new URLSearchParams(args[1].split('?')[1]);",
  "  const sha = query.get('head_sha');",
  "  const mode = process.env.STUB_REUSE || 'success';",
  "  if (mode === 'unreadable') out('{');",
  "  if (mode === 'missing' || (process.env.STUB_REUSE_SHA && sha !== process.env.STUB_REUSE_SHA)) out('{\"workflow_runs\":[]}');",
  "  const queue = query.get('event') === 'merge_group';",
  "  if (mode.startsWith('merge-group') && !queue) out('{\"workflow_runs\":[]}');",
  "  const run = { id: 42, run_attempt: 2, path: '.github/workflows/ci.yml', event: 'push', head_branch: 'stage', head_sha: sha, status: 'completed', conclusion: 'success' };",
  "  if (queue) Object.assign(run, { event: 'merge_group', head_branch: mode === 'merge-group-other-branch' ? 'feature/x' : 'gh-readonly-queue/stage/pr-3-abc' });",
  "  if (mode === 'pr') run.event = 'pull_request';",
  "  if (mode === 'other-workflow') run.path = '.github/workflows/other.yml';",
  "  if (mode === 'other-branch') run.head_branch = 'main';",
  "  if (mode === 'other-sha') run.head_sha = '0'.repeat(40);",
  "  if (mode === 'pending') Object.assign(run, { status: 'in_progress', conclusion: null });",
  "  if (mode === 'failure') run.conclusion = 'failure';",
  '  out(JSON.stringify({ workflow_runs: [run] }));',
  '}',
  "if (args[0] === 'api' && args[1].endsWith('/runs/42/attempts/2/jobs')) {",
  "  const request = calls().find((call) => call.args[1]?.includes('/workflows/ci.yml/runs?'));",
  "  const sha = new URLSearchParams(request.args[1].split('?')[1]).get('head_sha');",
  "  const mode = process.env.STUB_REUSE;",
  '  const jobs = [{',
  "    name: 'checks', head_sha: sha, status: 'completed', conclusion: mode === 'skipped-job' ? 'skipped' : 'success',",
  "    steps: [{ name: 'Run node ok.mjs', status: 'completed', conclusion: mode === 'skipped-step' ? 'skipped' : 'success' }],",
  '  }, {',
  "    name: 'checks-scripts', head_sha: mode === 'other-job-sha' ? '0'.repeat(40) : sha, status: 'completed', conclusion: 'success',",
  "    steps: [{ name: 'Native modules', status: 'completed', conclusion: 'success' }, { name: 'Run node ok2.mjs', status: 'completed', conclusion: 'success' }],",
  '  }];',
  "  if (mode === 'missing-job') jobs.pop();",
  '  out(JSON.stringify({ jobs }));',
  '}',
  `const RELEASES = ${JSON.stringify(releasesFile)};`,
  "const releases = fs.existsSync(RELEASES) ? JSON.parse(fs.readFileSync(RELEASES, 'utf8')) : {};",
  "const keep = () => fs.writeFileSync(RELEASES, JSON.stringify(releases));",
  "if (args[0] === 'release' && args[1] === 'create') { releases[args[2]] = { isDraft: args.includes('--draft'), assets: [] }; keep(); out('https://github.com/o/r/releases/' + args[2]); }",
  "if (args[0] === 'release' && args[1] === 'view' && releases[args[2]]) out(JSON.stringify({ tagName: args[2], url: 'https://github.com/o/r/releases/' + args[2], ...releases[args[2]] }));",
  "if (args[0] === 'run' && args[1] === 'list' && args.includes('release-artifacts.yml')) {",
  "  const build = process.env.STUB_BUILD || 'publishes';",
  "  const tag = Object.keys(releases).at(-1);",
  "  if (build === 'none' || !tag) out('[]');",
  "  if (build === 'publishes') { releases[tag] = { isDraft: false, assets: ['dodd-core-x-darwin-arm64.tar.gz', 'SHA256SUMS'].map((name) => ({ name })) }; keep(); }",
  "  out(JSON.stringify([{ databaseId: 77, status: build === 'going' ? 'in_progress' : 'completed', conclusion: { publishes: 'success', red: 'failure' }[build] || '', event: 'push', headBranch: tag, url: 'https://ci.example/run/77' }]));",
  '}',
  "if (args[0] === 'run' && args[1] === 'view') out(JSON.stringify({ jobs: [{ name: 'build (win32-x64)', status: 'completed', conclusion: 'success' }, { name: 'mac (darwin-x64)', status: 'completed', conclusion: 'failure' }] }));",
  "if (args[0] === 'run' && args[1] === 'list') {",
  "  const s = process.env.STUB_CI || 'success';",
  "  if (s === 'none') out('[]');",
  "  if (s === 'error') { process.stderr.write('fixture CI lookup failed\\n'); process.exit(1); }",
  // CI on the release commit passed; `s` is how the run on any other commit (the merge) stands.
  "  if (process.env.STUB_TESTED) {",
  "    const own = args.includes(process.env.STUB_TESTED);",
  "    const run = (event, conclusion) => ({ name: 'ci', status: conclusion ? 'completed' : 'in_progress', conclusion, url: 'https://ci.example/run/' + (own ? 1 : 2), event });",
  "    if (own) out(JSON.stringify([run('push', 'success')].concat(process.env.STUB_TESTED_PR === 'none' ? [] : run('pull_request', process.env.STUB_TESTED_PR || 'success'))));",
  "    if (s === 'unlisted') out('[]');",
  "    if (s === 'rerun') out(JSON.stringify([{ ...run('push', null), attempt: 2 }]));",
  "    if (s === 'failure-and-running') out(JSON.stringify([run('workflow_dispatch', null), run('push', 'failure')]));",
  "    out(JSON.stringify([run('push', s === 'running' ? null : s)]));",
  "  }",
  "  if (s === 'missing-then-failure') {",
  "    const lists = calls().filter((call) => call.args[0] === 'run' && call.args[1] === 'list');",
  "    if (lists.length === 1) out('[]');",
  "    out(JSON.stringify([{ name: 'ci', status: 'completed', conclusion: 'failure', event: 'push' }]));",
  "  }",
  "  out(JSON.stringify([{ name: 'ci', status: 'completed', conclusion: s, url: 'https://ci.example/run/1', event: 'push' }]));",
  '}',
  // --finish reads the text of the PR whose merge is the tip of main; by default it says that every check ran.
  "if (args[0] === 'pr' && args[1] === 'list' && args.includes('merged')) {",
  `  const oid = execFileSync('git', ['--git-dir', ${JSON.stringify(origin)}, 'rev-parse', 'refs/heads/main'], { encoding: 'utf8' }).trim();`,
  "  out(JSON.stringify([{ number: 9, url: 'https://github.com/o/r/pull/9', body: '<!-- release checks skipped: none -->', mergeCommit: { oid } }]));",
  '}',
  "if (args[0] === 'pr' && args[1] === 'list' && args.includes('all')) out(process.env.STUB_PR_ALL || '[]');",
  "if (args[0] === 'pr' && args[1] === 'list') out(process.env.STUB_PR_OPEN ? JSON.stringify([{ number: 7, url: 'https://github.com/o/r/pull/7', title: process.env.STUB_PR_TITLE || 'Release old' }]) : '[]');",
  "if (args[0] === 'pr' && args[1] === 'create') out('https://github.com/o/r/pull/9');",
  "if (args[0] === 'release' && args[1] === 'view') { process.stderr.write('release not found\\n'); process.exit(1); }",
  'process.exit(0);',
].join('\n'));

// A temp workspace for the release lock and the notices: never the real one
// (DODD_HOME and CLAUDE_CODE_SESSION_ID are set in a Dodd session).
const ws = path.join(tmp, 'ws');
fs.mkdirSync(path.join(ws, 'content'), { recursive: true });
put(path.join(ws, 'dodd.config.yaml'), 'instance:\n  name: selftest\n');
const lockFile = path.join(ws, '.dodd', 'locks', 'release-o-r.json');
const noticeLines = () => {
  const dir = path.join(ws, '.dodd', 'notices');
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl')).flatMap((f) => fs.readFileSync(path.join(dir, f), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)));
};
const readLockFile = () => (fs.existsSync(lockFile) ? JSON.parse(fs.readFileSync(lockFile, 'utf8')) : null);
const plantLock = (rec) => put(lockFile, JSON.stringify({ kind: 'release', repo: 'o/r', host: 'h', startedAt: '2026-11-08T10:00:00.000Z', ...rec }));
const DEAD_PID = 999_999_9;
const readLockAt = (f) => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null);

const calls = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
const baseEnv = () => {
  const env = { ...gitEnv, DODD_GH_BIN: stub, STUB_LOG: log, LEAK_SCAN_DENYLIST: 'zz-selftest-term-zz', DODD_RELEASE_POLL_MS: '1', DODD_HOME: ws, CLAUDE_CODE_SESSION_ID: 'selftest-session-0001', HOME: path.join(tmp, 'home'), USERPROFILE: path.join(tmp, 'home') };
  for (const k of ['GH_TOKEN', 'GITHUB_TOKEN', 'DODD_GH_ACCOUNTS', 'DODD_RELEASE_PUBLISH_REPOS', 'STUB_CI', 'STUB_TESTED', 'STUB_TESTED_PR', 'STUB_REUSE', 'STUB_REUSE_SHA', 'STUB_PR_OPEN', 'STUB_PR_TITLE', 'STUB_PR_ALL', 'STUB_LOGIN', 'STUB_BUILD', 'CHECK_FAIL', 'LEAK_SCAN_DENYLIST_FILE', 'JARVIS_HOME']) delete env[k];
  return env;
};
const release = (args, env = {}) => {
  fs.rmSync(log, { force: true });
  const r = spawnSync(process.execPath, ['--import', pathToFileURL(clock).href, RELEASE, ...args, '--dir', work, '--repo', 'o/r', '--gh-user', 'tester'], { encoding: 'utf8', env: { ...baseEnv(), ...env }, timeout: 120_000 });
  return { status: r.status, out: `${r.stdout}\n${r.stderr}`, calls: calls() };
};
const originRev = (ref) => {
  try {
    return execFileSync('git', ['--git-dir', origin, 'rev-parse', '--verify', '--quiet', ref], { encoding: 'utf8' }).trim();
  } catch {
    return null;
  }
};
const ghSub = (c) => c.args.slice(0, 2).join(' ');
const reuseLookups = (r) => r.calls.filter((c) => c.args[0] === 'api' && c.args[1].startsWith('repos/o/r/actions/'));
const timing = (r, line) => r.out.split(/\r?\n/).includes(`  ${line}`);

/** 20 processes take one lock at the same moment (a start barrier); returns their answers. */
async function race(file, holderPid) {
  const child = path.join(tmp, 'lock-race.mjs');
  const locks = pathToFileURL(path.join(HERE, '..', '..', 'packages', 'core-lib', 'src', 'locks.mjs')).href;
  put(child, [
    `import { takeLock } from ${JSON.stringify(locks)};`,
    'const [file, at, stalePid] = process.argv.slice(2);',
    'while (Date.now() < Number(at)) { /* barrier */ }',
    'const r = takeLock(file, { pid: process.pid, n: process.pid }, { isStale: (h) => Number(stalePid) > 0 && h.pid === Number(stalePid) });',
    'process.stdout.write(JSON.stringify({ ok: r.ok, holder: r.ok ? null : r.holder?.pid ?? null }));',
  ].join('\n'));
  const at = Date.now() + 1500;
  const runs = Array.from({ length: 20 }, () => new Promise((resolve) => {
    const p = spawn(process.execPath, [child, file, String(at), String(holderPid ?? 0)], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    p.stdout.on('data', (d) => (out += d));
    p.on('close', () => {
      try {
        resolve(JSON.parse(out));
      } catch {
        resolve({ ok: null, out });
      }
    });
  }));
  return Promise.all(runs);
}

try {
  // ---------- the lock primitive under a race
  if (want('1')) {
    const free = path.join(tmp, 'race', 'free.json');
    const a = await race(free);
    const winner = readLockAt(free)?.pid;
    check('race: 20 processes take one free lock, exactly one wins, the others name the winner', a.filter((x) => x.ok === true).length === 1 && a.filter((x) => x.ok === false).every((x) => x.holder === winner), a);
    const stale = path.join(tmp, 'race', 'stale.json');
    put(stale, JSON.stringify({ pid: DEAD_PID }));
    const b = await race(stale, DEAD_PID);
    check('race: 20 processes take over one stale lock, exactly one wins (tombstone rename)', b.filter((x) => x.ok === true).length === 1 && readLockAt(stale)?.pid !== DEAD_PID, b);
  }

  // ---------- the prod upgrade plan's blockers: a single checkout and the versions layout.
  // One source repo (init, then an annotated v1.0.0, then a later commit), installed both ways.
  if (want('1')) {
    const P = path.join(tmp, 'prod');
    const src = path.join(P, 'src');
    fs.mkdirSync(src, { recursive: true });
    sh(src, ['init', '-q', '-b', 'main']);
    put(path.join(src, '.gitignore'), 'node_modules/\n');
    put(path.join(src, 'package.json'), '{\n  "name": "dodd-core",\n  "version": "0.9.0"\n}\n');
    sh(src, ['add', '-A']);
    sh(src, ['commit', '-q', '-m', 'init']);
    const c0 = sh(src, ['rev-parse', 'HEAD']);
    put(path.join(src, 'package.json'), '{\n  "name": "dodd-core",\n  "version": "1.0.0"\n}\n');
    sh(src, ['commit', '-q', '-am', 'Release 1.0.0']);
    sh(src, ['tag', '-a', '-m', 'v1.0.0', 'v1.0.0']);
    put(path.join(src, 'later.txt'), 'after the release\n');
    sh(src, ['add', '-A']);
    sh(src, ['commit', '-q', '-m', 'Later change']);
    const c2 = sh(src, ['rev-parse', 'HEAD']);
    const release = gitIn(src);
    const blockersOf = (dir, releaseCommit = c2) => prodBlockers(dir, { release, releaseCommit, prodVersion: '1.0.0' });

    // A single checkout (<org>/dodd-core as a plain clone).
    const single = path.join(P, 'single', 'dodd-core');
    fs.mkdirSync(path.dirname(single), { recursive: true });
    sh(P, ['clone', '-q', src, single]);
    let b = blockersOf(single);
    check('prod blockers, single checkout on main: none', b.layout === 'single' && b.blockers.length === 0, b);
    sh(single, ['checkout', '-q', '--detach', 'v1.0.0']);
    b = blockersOf(single);
    check('prod blockers, single checkout detached at v1.0.0: blocked, not on main (the rule outside the versions layout)',
      b.layout === 'single' && b.blockers.length === 1 && /on a detached HEAD, not main/.test(b.blockers[0]), b);

    // The versions layout: <org>/dodd-core is a junction to versions/dodd-core@1.0.0, detached at v1.0.0.
    const org = path.join(P, 'org');
    const V = path.join(org, 'versions');
    const store = path.join(V, 'dodd-core.git');
    const link = path.join(org, 'dodd-core');
    fs.mkdirSync(V, { recursive: true });
    sh(P, ['clone', '-q', '--bare', src, store]);
    writeState(V, { repos: { 'dodd-core': { link, store, current: '1.0.0', previous: null } } });
    const folder = prepareVersion(V, { name: 'dodd-core', store }, '1.0.0');
    flipLink(link, folder);
    check('prod blockers fixture: the junction is a release folder of the versions layout', versionInfo(link)?.version === '1.0.0', versionInfo(link));
    b = blockersOf(link);
    check('prod blockers, versions layout detached at v1.0.0: none (the same state that blocks a single checkout)',
      b.layout === 'versions' && b.state === 'detached at v1.0.0' && b.blockers.length === 0, b);
    sh(folder, ['checkout', '-q', '--detach', c2]);
    b = blockersOf(link);
    check('prod blockers, versions layout detached but not at v<package.json version>: blocked', b.blockers.length === 1 && /HEAD [0-9a-f]{7} is not at v1\.0\.0/.test(b.blockers[0]), b);
    sh(folder, ['checkout', '-q', '--detach', 'v1.0.0']);
    sh(folder, ['switch', '-q', '-c', 'local']);
    b = blockersOf(link);
    check('prod blockers, versions layout on a branch: blocked', b.blockers.length === 1 && /on branch local, not detached at v1\.0\.0/.test(b.blockers[0]), b);
    sh(folder, ['checkout', '-q', '--detach', 'v1.0.0']);
    put(path.join(folder, 'stray.txt'), 'x\n');
    b = blockersOf(link);
    check('prod blockers, versions layout with an uncommitted change: still blocked', b.blockers.length === 1 && /1 uncommitted change/.test(b.blockers[0]), b);
    fs.rmSync(path.join(folder, 'stray.txt'));
    b = blockersOf(link, c0);
    check('prod blockers, versions layout at a HEAD the release does not contain: still blocked', b.blockers.length === 1 && /not contained in the release/.test(b.blockers[0]), b);
    sh(folder, ['commit', '-q', '--allow-empty', '-m', 'A local commit']);
    b = blockersOf(link);
    check('prod blockers, versions layout at a HEAD not in the release repo: still blocked', b.blockers.some((x) => /is not in this repo/.test(x)), b);
    sh(folder, ['checkout', '-q', '--detach', 'v1.0.0']);
    // Leave no junction behind: the temp folder is removed recursively at the end.
    fs.unlinkSync(link);

    // fetchTags must refuse a checkout with no origin remote even if a local folder named "origin" exists.
    const noRemote = path.join(P, 'no-remote');
    const decoyOrigin = path.join(noRemote, 'origin');
    fs.mkdirSync(decoyOrigin, { recursive: true });
    sh(decoyOrigin, ['init', '-q', '-b', 'main']);
    put(path.join(decoyOrigin, 'a.txt'), 'decoy\n');
    sh(decoyOrigin, ['add', '-A']);
    sh(decoyOrigin, ['commit', '-q', '-m', 'decoy']);
    sh(decoyOrigin, ['tag', '-a', '-m', 'v9.9.9', 'v9.9.9']);
    sh(noRemote, ['init', '-q', '-b', 'main']);
    const ft = fetchTags(noRemote);
    check('fetchTags refuses a repo with no origin remote even when a ./origin repo exists',
      ft.ok === false && ft.error === 'no origin remote' && sh(noRemote, ['tag', '-l']) === '', JSON.stringify(ft));
  }

  // ---------- the retired one-shot and bad flags
  let r;
  if (want('1')) {
    r = release(['1.1.0']);
    check('one-shot release.mjs <version>: refused, prints both steps', r.status === 2 && /retired/.test(r.out) && /--prepare/.test(r.out) && /--finish/.test(r.out), r.out);
    r = release(['1.1.0', '--prepare', '--finish']);
    check('--prepare with --finish: refused', r.status === 2 && /not both/.test(r.out), r.out);
    r = release(['1.1.0', '--prepare', '--skip-ci']);
    check('--skip-ci is gone', r.status === 2 && /gone/.test(r.out), r.out);
    r = release(['1.1.0', '--prepare', '--bundle', tmp]);
    check('--bundle needs --finish', r.status === 2 && /--bundle goes with --finish/.test(r.out), r.out);

    // ---------- --prepare refusals
    r = release(['1.1.0', '--prepare']);
    check('--prepare on main: refused, names the stage checkout to make', r.status === 2 && /runs in a checkout of stage/.test(r.out) && /worktree add/.test(r.out), r.out);
  }
  sh(work, ['switch', '-q', 'stage']);
  if (want('1')) {
    put(path.join(work, 'stray.txt'), 'x\n');
    r = release(['1.1.0', '--prepare']);
    check('--prepare with uncommitted changes: refused', r.status === 2 && /uncommitted changes/.test(r.out) && /stray\.txt/.test(r.out), r.out);
    fs.rmSync(path.join(work, 'stray.txt'));
    r = release(['1.0.0', '--prepare']);
    check('--prepare with a version not above package.json: refused', r.status === 2 && /not above the current version 1\.0\.0/.test(r.out), r.out);
  }

  sh(seed, ['fetch', '-q', 'origin']);
  sh(seed, ['switch', '-q', '-c', 'stage', 'origin/stage']);
  put(path.join(seed, 'feature.txt'), 'feature\n');
  put(path.join(seed, 'CHANGELOG.md'), fs.readFileSync(path.join(seed, 'CHANGELOG.md'), 'utf8').replace('- A change.\n', '- A change.\n- **Fixed:** Login loop — the page no longer reloads forever.\n'));
  sh(seed, ['add', '-A']);
  sh(seed, ['commit', '-q', '-m', 'Add a feature (#3)']);
  sh(seed, ['push', '-q', 'origin', 'stage']);
  if (want('1')) {
    r = release(['1.1.0', '--prepare']);
    check('--prepare behind origin/stage: refused with the pull command', r.status === 2 && /not level with origin\/stage/.test(r.out) && /pull --ff-only/.test(r.out), r.out);
  }
  sh(work, ['pull', '-q', '--ff-only']);

  // ---------- --prepare and the upgrade steps (changelog/unreleased.md), in a second
  // clone: each case is a commit on origin/stage, put back afterwards, so `work` is untouched.
  if (want('2')) {
    const alt = path.join(tmp, 'alt');
    spawnSync('git', ['clone', '-q', origin, alt], { env: gitEnv });
    sh(alt, ['switch', '-q', 'stage']);
    const stageAt = originRev('refs/heads/stage');
    const unreleasedFile = path.join(seed, 'changelog', 'unreleased.md');
    const prepareWith = (text, args = [], fragments = {}) => {
      sh(seed, ['reset', '-q', '--hard', stageAt]);
      if (text === null) fs.rmSync(unreleasedFile, { force: true });
      else put(unreleasedFile, text);
      for (const [name, body] of Object.entries(fragments)) put(path.join(seed, 'changelog', 'unreleased', name), body);
      sh(seed, ['add', '-A']);
      sh(seed, ['commit', '-q', '--allow-empty', '-m', 'Upgrade steps case']);
      sh(seed, ['push', '-q', '-f', 'origin', 'stage']);
      sh(alt, ['fetch', '-q', 'origin']);
      sh(alt, ['reset', '-q', '--hard', 'origin/stage']);
      const before = noticeLines().length;
      fs.rmSync(log, { force: true });
      const r = spawnSync(process.execPath, [RELEASE, '1.1.0', '--prepare', ...args, '--dir', alt, '--repo', 'o/r', '--gh-user', 'tester'], { encoding: 'utf8', env: baseEnv(), timeout: 120_000 });
      return { status: r.status, out: `${r.stdout}\n${r.stderr}`, calls: calls(), newNotices: noticeLines().length - before, head: sh(alt, ['log', '-1', '--format=%s']) };
    };
    const untouched = (r) => r.head === 'Upgrade steps case' && !fs.existsSync(lockFile) && r.newNotices === 0 && !r.calls.some((c) => ['pr edit', 'pr create'].includes(ghSub(c))) && !/\$ node ok\.mjs/.test(r.out);
    let u = prepareWith(null);
    check('--prepare without changelog/unreleased.md: refused before the lock, the checks or any change; says to copy the template', u.status === 2 && /no upgrade steps for 1\.1\.0: changelog\/unreleased\.md is missing: copy changelog\/_template\.md/.test(u.out) && untouched(u), u.out);
    u = prepareWith(null, ['--dry-run']);
    check('--prepare --dry-run without it: refused the same way', u.status === 2 && /changelog\/unreleased\.md is missing/.test(u.out) && untouched(u), u.out);
    u = prepareWith('# Dodd core, unreleased\n\n## What changed\n\n- x\n');
    check('--prepare with no "## Upgrade steps" section: refused, nothing changed', u.status === 2 && /has no "## Upgrade steps" section/.test(u.out) && untouched(u), u.out);
    u = prepareWith(unreleasedWith('<!-- Before, Automatic, After, Optional, Verify, or None. -->'));
    check('--prepare with empty steps (a comment only): refused, names the five labels and None.', u.status === 2 && /are empty: write the five labels Before, Automatic, After, Optional, Verify/.test(u.out) && /`None\.`/.test(u.out) && untouched(u), u.out);
    u = prepareWith(TEMPLATE, ['--dry-run']);
    check('--prepare --dry-run with the untouched template ("..." bullets): refused', u.status === 2 && /are empty/.test(u.out) && untouched(u), u.out);
    u = prepareWith(unreleasedWith('None.'), ['--dry-run']);
    check('--prepare --dry-run with "None.": passes, no shape warning, and says it would rename the file', u.status === 0 && /Dry run/.test(u.out) && !/warning: the upgrade steps/.test(u.out) && /rename changelog\/unreleased\.md to changelog\/1\.1\.0\.md/.test(u.out), u.out);
    u = prepareWith(unreleasedWith('- **Before:** nothing.\n- **Automatic:** no migration.\n- **After:** restart the dashboard.\n- **Optional:** nothing.\n- **Verify:** doctor.'), ['--dry-run']);
    check('--prepare --dry-run with the five labels: passes, no warning', u.status === 0 && /Dry run/.test(u.out) && !/warning: the upgrade steps/.test(u.out), u.out);
    u = prepareWith(unreleasedWith('- **After:** restart.\n- **Before:** nothing.'), ['--dry-run']);
    check('--prepare --dry-run with labels missing and out of order: a warning, not a refusal', u.status === 0 && /warning: the upgrade steps in changelog\/unreleased\.md: no \*\*Automatic:\*\*/.test(u.out) && /out of order/.test(u.out), u.out);
    // Fragments replace the upgrade-steps file as the source: no unreleased.md is needed with them.
    u = prepareWith(null, ['--dry-run'], { '2026-12-10-a.md': '---\ntype: Added\nsummary: "A thing."\n---\n' });
    check('--prepare --dry-run with a fragment and no changelog/unreleased.md: passes and says it folds the fragment', u.status === 0 && /1 changelog fragment\(s\) to fold in/.test(u.out) && /write changelog\/1\.1\.0\.md/.test(u.out) && /git rm them/.test(u.out) && untouched(u), u.out);
    u = prepareWith(unreleasedWith('None.'), ['--dry-run'], { '2026-12-10-bad.md': '---\ntype: Bogus\nsummary: ""\n---\n' });
    check('--prepare with an invalid fragment: refused naming the file, the type and the summary, nothing changed',
      u.status === 2 && /cannot assemble 1\.1\.0 from changelog\/unreleased\//.test(u.out) && /2026-12-10-bad\.md: type "Bogus"/.test(u.out) && /summary is missing or empty/.test(u.out) && untouched(u), u.out);
    // Put origin/stage back where `work` has it.
    sh(seed, ['reset', '-q', '--hard', stageAt]);
    sh(seed, ['push', '-q', '-f', 'origin', 'stage']);
    check('the upgrade-steps cases leave origin/stage as it was', originRev('refs/heads/stage') === sh(work, ['rev-parse', 'HEAD']));
  }

  // ---------- --prepare and the dodd plugin's own version: a repository of its own, whose main has the
  // release v1.0.0 with the plugin at 0.5.0. Each case is one commit on stage.
  if (want('2')) {
    const P = path.join(tmp, 'plugin');
    const bare = path.join(P, 'origin.git');
    const dir = path.join(P, 'work');
    const plug = (rel) => path.join(dir, 'plugins', 'dodd', rel);
    const setVersion = (v) => put(plug('.claude-plugin/plugin.json'), `${JSON.stringify({ name: 'dodd', version: v }, null, 2)}\n`);
    fs.mkdirSync(P, { recursive: true });
    sh(P, ['clone', '-q', '--bare', seed, bare]);
    sh(P, ['clone', '-q', bare, dir]);
    sh(dir, ['switch', '-q', '-C', 'main', 'origin/main']);
    setVersion('0.5.0');
    put(plug('hooks/a.mjs'), 'export const a = 1;\n');
    put(plug('hooks/a.selftest.mjs'), '// a test\n');
    put(plug('skills/s/SKILL.md'), 'A skill that is long enough for git to see a rename.\nIt has a second line.\n');
    put(path.join(dir, 'packages', 'lib', 'x.mjs'), 'export const x = 1;\n');
    sh(dir, ['add', '-A']);
    sh(dir, ['commit', '-q', '-m', 'Release 1.0.0 (fixture)']);
    sh(dir, ['tag', '-a', '-m', 'v1.0.0', 'v1.0.0']);
    const released = sh(dir, ['rev-parse', 'HEAD']);
    sh(dir, ['push', '-q', 'origin', 'main', 'v1.0.0']);
    sh(dir, ['switch', '-q', '-C', 'stage']);
    const prepare = (change, args = ['--dry-run']) => {
      sh(dir, ['reset', '-q', '--hard', released]);
      change();
      sh(dir, ['add', '-A']);
      sh(dir, ['commit', '-q', '--allow-empty', '-m', 'Plugin case']);
      sh(dir, ['push', '-q', '-f', 'origin', 'HEAD:refs/heads/stage']);
      const [head, notices] = [sh(dir, ['rev-parse', 'HEAD']), noticeLines().length];
      fs.rmSync(log, { force: true });
      const r = spawnSync(process.execPath, [RELEASE, '1.1.0', '--prepare', '--no-smoke', ...args, '--dir', dir, '--repo', 'o/r', '--gh-user', 'tester'], { encoding: 'utf8', env: baseEnv(), timeout: 120_000 });
      const out = `${r.stdout}\n${r.stderr}`;
      const untouched = sh(dir, ['rev-parse', 'HEAD']) === head && sh(dir, ['status', '--porcelain']) === '' && !fs.existsSync(lockFile) && noticeLines().length === notices &&
        sh(dir, ['ls-remote', 'origin', 'refs/heads/stage']).startsWith(head) && !r.stdout.includes('== Release lock');
      return { status: r.status, out, untouched, calls: calls() };
    };
    const changeHook = () => put(plug('hooks/a.mjs'), 'export const a = 2;\n');
    const refused = (r, ...lines) => r.status === 2 && r.untouched && lines.every((l) => r.out.includes(l));
    const passes = (r, line) => r.status === 0 && r.out.includes(`  dodd plugin version: ok (${line}`);

    let p = prepare(changeHook, []);
    check('plugin changed, same version: a real --prepare refuses before the lock and any change, names the file and the version',
      refused(p, 'it changed since v1.0.0, but its version is still 0.5.0:\n  changed plugins/dodd/hooks/a.mjs\n'), p.out);
    p = prepare(changeHook);
    check('plugin changed, same version: --dry-run refuses too', refused(p, 'is still 0.5.0'), p.out);
    p = prepare(() => { changeHook(); setVersion('0.5.1'); });
    check('plugin changed with a new version: passes, names both versions and the file',
      passes(p, '0.5.0 -> 0.5.1 since v1.0.0:') && p.out.includes('  changed plugins/dodd/hooks/a.mjs'), p.out);
    p = prepare(() => { changeHook(); setVersion('0.4.9'); });
    check('plugin version went down: refused with both versions', refused(p, 'went down from 0.5.0 to 0.4.9', 'changed plugins/dodd/hooks/a.mjs'), p.out);
    p = prepare(() => { changeHook(); setVersion('0.10.0'); });
    check('plugin version 0.10.0 is above 0.5.0', passes(p, '0.5.0 -> 0.10.0'), p.out);
    p = prepare(() => { changeHook(); setVersion('next'); });
    check('plugin version unreadable: refused', refused(p, 'has no readable version'), p.out);
    p = prepare(() => { put(plug('hooks/a.selftest.mjs'), '// another test\n'); put(plug('hooks/b.test.tsx'), '// new\n'); });
    check('only self-tests of the plugin changed: passes and says so', passes(p, 'unchanged since v1.0.0, except for self-tests)'), p.out);
    p = prepare(() => put(plug('skills/s/x.test.mjs'), '// a file of a skill\n'));
    check('a file of a skill with the name of a test counts', refused(p, 'added plugins/dodd/skills/s/x.test.mjs'), p.out);
    p = prepare(() => {});
    check('nothing changed: passes', passes(p, 'unchanged since v1.0.0)'), p.out);
    p = prepare(() => put(path.join(dir, 'packages', 'lib', 'x.mjs'), 'export const x = 2;\n'));
    check('only a file outside the plugin changed: passes', passes(p, 'unchanged since v1.0.0)'), p.out);
    p = prepare(() => fs.rmSync(plug('hooks/a.mjs')));
    check('a deleted plugin file counts', refused(p, 'deleted plugins/dodd/hooks/a.mjs'), p.out);
    p = prepare(() => sh(dir, ['mv', 'plugins/dodd/skills/s', 'plugins/dodd/skills/né w']));
    check('a renamed plugin file counts under both names, spelled as they are',
      refused(p, 'deleted plugins/dodd/skills/s/SKILL.md', 'added plugins/dodd/skills/né w/SKILL.md'), p.out);
    p = prepare(() => sh(dir, ['mv', 'plugins/dodd/hooks/a.mjs', 'plugins/dodd/hooks/a2.selftest.mjs']));
    check('a hook renamed to a self-test is a deleted hook', refused(p, 'deleted plugins/dodd/hooks/a.mjs') && !p.out.includes('a2.selftest'), p.out);
    p = prepare(() => fs.rmSync(plug(''), { recursive: true }));
    check('the whole plugin deleted: refused', refused(p, 'has no readable version', 'deleted plugins/dodd/.claude-plugin/plugin.json'), p.out);
    // A tag beside main is no release: v1.0.5 has the change already, so against it nothing would differ.
    p = prepare(() => { changeHook(); sh(dir, ['add', '-A']); sh(dir, ['commit', '-q', '-m', 'Side']); sh(dir, ['tag', 'v1.0.5']); });
    check('a newer tag that is not on main is not the last release', refused(p, 'since v1.0.0, but its version is still 0.5.0'), p.out);
    sh(dir, ['tag', '-d', 'v1.0.5']);
    // A setting of the user's Git that puts several tags on one line must not hide the last release.
    sh(dir, ['tag', 'v0.9.0', released]);
    sh(dir, ['config', 'column.ui', 'always']);
    p = prepare(changeHook);
    check('column.ui=always with two release tags: the last release is still found', refused(p, 'since v1.0.0, but its version is still 0.5.0'), p.out);
    sh(dir, ['config', '--unset', 'column.ui']);
    sh(dir, ['tag', '-d', 'v0.9.0']);

    sh(dir, ['tag', '-d', 'v1.0.0']);
    sh(dir, ['push', '-q', 'origin', ':refs/tags/v1.0.0']);
    p = prepare(changeHook);
    check('no release tag: --dry-run goes on, says not checked, and never ok', p.status === 0 && p.out.includes('dodd plugin version: unchecked (not checked: no earlier release tag') &&
      /NOT everything was checked: dodd plugin version/.test(p.out) && !p.out.includes('dodd plugin version: ok'), p.out);
    p = prepare(changeHook, []);
    const body = p.calls.find((c) => ghSub(c) === 'pr create')?.body ?? '';
    check('no release tag: the release PR says NOT CHECKED', p.status === 0 && body.includes('| dodd plugin version | NOT CHECKED | not checked: no earlier release tag') &&
      body.includes('**Not everything was checked: dodd plugin version'), p.out + body);
    // That release is left open on purpose: take its lock away for the cases below.
    fs.rmSync(lockFile, { force: true });
  }

  // Fresh prepares must render the written, dated section, including folded
  // fragments. A resumed prepare already reads it, so compare both paths.
  if (want('2')) for (const mixed of [false, true]) {
    const name = mixed ? 'mixed legacy and fragments' : 'fragment-only';
    const fixture = path.join(tmp, mixed ? 'fresh-mixed' : 'fresh-fragments');
    const fixtureOrigin = path.join(fixture, 'origin.git');
    const fixtureWork = path.join(fixture, 'work');
    const fixtureWs = path.join(fixture, 'ws');
    fs.mkdirSync(fixture, { recursive: true });
    fs.mkdirSync(path.join(fixtureWs, 'content'), { recursive: true });
    sh(fixture, ['clone', '-q', '--bare', seed, fixtureOrigin]);
    sh(fixture, ['clone', '-q', fixtureOrigin, fixtureWork]);
    sh(fixtureWork, ['switch', '-q', 'stage']);
    put(path.join(fixtureWork, 'CHANGELOG.md'), `# Changelog\n\n## Unreleased\n\n${mixed ? '- Legacy fixture behavior.\n\n' : ''}## 1.0.0 (2026-01-01)\n\n- First.\n`);
    fs.rmSync(path.join(fixtureWork, 'changelog', 'unreleased.md'));
    sh(fixtureWork, ['add', '-A']);
    sh(fixtureWork, ['commit', '-q', '-m', 'Legacy fixture behavior (#21)']);
    for (const [file, type, summary, step, pr] of [
      ['added', 'Added', 'Fixture capability — a folded addition.', 'After', 22],
      ['fixed', 'Fixed', 'Fixture correction — a folded fix.', 'Verify', 23],
    ]) {
      put(path.join(fixtureWork, 'changelog', 'unreleased', `2026-12-11-${file}.md`),
        `---\ntype: ${type}\nsummary: "${summary}"\n---\n\n## Upgrade steps\n- **${step}:** Check the ${file} fixture.\n`);
      sh(fixtureWork, ['add', '-A']);
      sh(fixtureWork, ['commit', '-q', '-m', `Add ${file} fragment (#${pr})`]);
    }
    sh(fixtureWork, ['push', '-q', 'origin', 'stage']);
    const mainBefore = sh(fixtureWork, ['rev-parse', 'origin/main']);
    const prepare = (env = {}) => {
      fs.rmSync(log, { force: true });
      const result = spawnSync(process.execPath, [RELEASE, '1.1.0', '--prepare', '--no-smoke', '--dir', fixtureWork, '--repo', 'o/r', '--gh-user', 'tester'],
        { encoding: 'utf8', env: { ...baseEnv(), DODD_HOME: fixtureWs, ...env }, timeout: 120_000 });
      return { status: result.status, out: `${result.stdout}\n${result.stderr}`, calls: calls() };
    };
    const fresh = prepare();
    const freshBody = fresh.calls.find((c) => ghSub(c) === 'pr create')?.body ?? '';
    const preview = (body) => body.match(/<details><summary>GitHub release notes[^\n]*\n([\s\S]*?)\n<\/details>/)?.[1] ?? '';
    const datedBody = sections(fs.readFileSync(path.join(fixtureWork, 'CHANGELOG.md'), 'utf8')).find((s) => s.version === '1.1.0')?.body;
    check(`fresh ${name}: prepares once, creates the PR, leaves main and release tags untouched`,
      fresh.status === 0 && !fresh.out.includes('resuming:') && !!freshBody &&
      sh(fixtureWork, ['ls-remote', 'origin', 'refs/heads/main']).startsWith(mainBefore) &&
      !sh(fixtureWork, ['ls-remote', 'origin', 'refs/tags/v1.1.0']) &&
      !fresh.calls.some((c) => ghSub(c) === 'release create'), fresh.out);
    const expectedSummary = mixed ? '3 changes: 1 added, 1 changed, 1 fixed.' : '2 changes: 1 added, 1 fixed.';
    const freshPreview = preview(freshBody);
    check(`fresh ${name}: preview includes every folded entry, its PR and upgrade steps`,
      freshPreview.includes(expectedSummary) && freshPreview.includes('- Fixture capability (#22)') &&
      freshPreview.includes('- Fixture correction (#23)') &&
      (!mixed || freshPreview.includes('- Legacy fixture behavior. (#21)')) &&
      freshPreview.includes('- **After:** Check the added fixture.') &&
      freshPreview.includes('- **Verify:** Check the fixed fixture.'), freshBody);
    check(`fresh ${name}: PR changelog is the complete dated body`,
      !!datedBody && freshBody.includes(`<details><summary>Changelog section</summary>\n\n${datedBody}\n\n</details>`), freshBody);
    const resumed = prepare({ STUB_PR_OPEN: '1', STUB_PR_TITLE: 'Release 1.1.0' });
    const resumedBody = resumed.calls.find((c) => ghSub(c) === 'pr edit')?.body ?? '';
    check(`fresh ${name}: resumed prepare preserves the preview and complete changelog`,
      resumed.status === 0 && resumed.out.includes('resuming:') && !!freshPreview &&
      preview(resumedBody) === freshPreview && resumedBody.includes(`\n\n${datedBody}\n\n</details>`), resumedBody || resumed.out);
  }

  if (want('3') || want('5')) {
  const stageBefore = originRev('refs/heads/stage');
  const dryPrepare = ['1.1.0', '--prepare', '--dry-run'];
  if (want('3')) {
  r = release(dryPrepare, { CHECK_FAIL: '1' });
  check('--prepare reuses a successful ci.yml stage push whose parallel jobs together ran the commands',
    r.status === 0 && /reusing passed stage push CI/.test(r.out) && !/\$ node ok\.mjs/.test(r.out) && reuseLookups(r).map((c) => c.args[1]).join('\n') ===
    `repos/o/r/actions/workflows/ci.yml/runs?branch=stage&event=push&head_sha=${stageBefore}&per_page=1\nrepos/o/r/actions/runs/42/attempts/2/jobs`, r);
  check('prepare dry-run timings distinguish reuse, the executed denylist scan and unrun phases',
    r.out.includes('== prepare timings (dry run)') &&
    ['Denylist leak scan: passed (0.125 s)', 'Prepare checks: reused exact-stage CI (0.125 s)',
      'Release commit: skipped (dry run)', 'Stage push: skipped (dry run)', 'Release CI wait: skipped (dry run)',
      'Evidence: doctor not run, prod plan not run, smoke not run (0.125 s)', 'Release PR: skipped (dry run)', 'Total: completed (0.875 s)']
      .every((line) => timing(r, line)), r.out);
  // A merge-queue landing: stage's own push run skipped the self-tests; the group run of that commit passed them.
  r = release(dryPrepare, { CHECK_FAIL: '1', STUB_REUSE: 'merge-group' });
  check('--prepare reuses the passed merge_group run of the commit the queue pushed to stage',
    r.status === 0 && /reusing passed merge-queue CI on/.test(r.out) && !/\$ node ok\.mjs/.test(r.out), r);
  r = release(dryPrepare, { CHECK_FAIL: '1', STUB_REUSE: 'merge-group-other-branch' });
  check('--prepare ignores a merge_group-event run on a branch outside gh-readonly-queue/stage/',
    r.status === 2 && /check failed: node ok\.mjs/.test(r.out), r);
  r = release(dryPrepare, { STUB_REUSE: 'missing' });
  check('prepare dry-run timings report a successful local replay when reuse is unavailable',
    r.status === 0 && /\$ node ok\.mjs/.test(r.out) && timing(r, 'Prepare checks: passed locally (0.125 s)'), r.out);
  for (const [mode, lookups] of [
    ['pr', 2], ['other-workflow', 2], ['other-branch', 2], ['other-sha', 2], ['missing', 2], ['pending', 2],
  ]) {
    r = release(dryPrepare, { CHECK_FAIL: '1', STUB_REUSE: mode });
    check(`--prepare with ${mode} reuse evidence: falls back to local checks without polling`,
      r.status === 2 && /check failed: node ok\.mjs/.test(r.out) && reuseLookups(r).length === lookups && !r.calls.some((c) => ghSub(c) === 'run list'), r);
  }
  }
  if (want('5')) {
  for (const [mode, lookups] of [
    ['failure', 2], ['unreadable', 2], ['skipped-job', 4], ['skipped-step', 4],
    ['missing-job', 4], ['other-job-sha', 4],
  ]) {
    r = release(dryPrepare, { CHECK_FAIL: '1', STUB_REUSE: mode });
    check(`--prepare with ${mode} reuse evidence: falls back to local checks without polling`,
      r.status === 2 && /check failed: node ok\.mjs/.test(r.out) && reuseLookups(r).length === lookups && !r.calls.some((c) => ghSub(c) === 'run list'), r);
  }
  r = release(dryPrepare, { LEAK_SCAN_DENYLIST: 'A change, in detail' });
  check('--prepare still requires the local denylist scan when stage push CI passes',
    r.status === 2 && /leak scan found something/.test(r.out) && !/\$ node ok\.mjs/.test(r.out), r.out);
  check('denylist failures report elapsed time and leave checks unreached',
    timing(r, 'Denylist leak scan: failed (0.125 s)') && !r.out.includes('  Prepare checks:') &&
    timing(r, 'Total: failed, exit 2 (0.375 s)'), r.out);

  r = release(['1.1.0', '--prepare'], { CHECK_FAIL: '1', STUB_REUSE: 'failure' });
  check('--prepare with a failing check: refused before any commit', r.status === 2 && /check failed: node ok\.mjs/.test(r.out) && originRev('refs/heads/stage') === stageBefore && sh(work, ['log', '-1', '--format=%s']) === 'Add a feature (#3)', r.out);
  check('local check failures report elapsed time and leave the push unreached',
    timing(r, 'Prepare checks: failed (0.125 s)') && !r.out.includes('  Stage push:'), r.out);
  check('--prepare skips "pnpm install" from ci.yml', !/\$ pnpm install/.test(r.out), r.out);
  check('--prepare with a failing check: the lock is given back and a release.done (aborted) notice follows the hold',
    !fs.existsSync(lockFile) && noticeLines().map((n) => n.kind).join(',') === 'release.hold,release.done' && noticeLines()[1].data.aborted === true && noticeLines()[0].repo === 'o/r' && noticeLines()[0].session === 'selftest-session-0001', noticeLines());

  // An unpublished release commit can have the right subject and parent and still change source.
  put(path.join(work, 'ok.mjs'), 'process.exit(1);\n');
  put(path.join(work, 'package.json'), '{ "name": "fixture", "version": "1.1.0" }\n');
  put(path.join(work, 'CHANGELOG.md'), '# Changelog\n\n## 1.1.0 (2026-01-02)\n\n- A change.\n');
  sh(work, ['commit', '-q', '-am', 'Release 1.1.0']);
  const unpublished = sh(work, ['rev-parse', 'HEAD']);
  r = release(['1.1.0', '--prepare'], { STUB_REUSE_SHA: stageBefore });
  check('--prepare rerun with a source edit and green parent CI: checks unpublished HEAD locally before push',
    r.status === 2 && /resuming: .*not pushed yet/.test(r.out) && /check failed: node ok\.mjs/.test(r.out) &&
    originRev('refs/heads/stage') === stageBefore && reuseLookups(r).length === 2 && reuseLookups(r)[0].args[1].includes(`head_sha=${unpublished}&`), r);
  sh(work, ['reset', '-q', '--keep', stageBefore]);
  }
  }

  // ---------- the GitHub layer: an open release PR for another version
  if (want('1')) {
  r = release(['1.1.0', '--prepare'], { STUB_PR_OPEN: '1', STUB_PR_TITLE: 'Release 1.0.5' });
  check('--prepare while "Release 1.0.5" is open: refused naming it, nothing edited or committed, no lock',
    r.status === 2 && /another stage -> main PR is open: #7 "Release 1\.0\.5"/.test(r.out) && !r.calls.some((c) => ['pr edit', 'pr create'].includes(ghSub(c))) &&
    sh(work, ['log', '-1', '--format=%s']) === 'Add a feature (#3)' && !fs.existsSync(lockFile), r.out);
  r = release(['1.1.0', '--prepare', '--dry-run'], { STUB_PR_OPEN: '1', STUB_PR_TITLE: 'Release 1.0.5' });
  check('--prepare --dry-run while another release PR is open: refused too', r.status === 2 && /another stage -> main PR is open/.test(r.out), r.out);

  // ---------- the local layer: a live holder, then a dead one
  plantLock({ version: '9.9.9', session: 'other-session-abcdef', pid: process.pid, phase: 'checks' });
  r = release(['1.1.0', '--prepare', '--dry-run']);
  check('--prepare --dry-run with a live holder: reports it HELD, by whom, and does not take it', r.status === 0 && /local lock: HELD, release 9\.9\.9 by session other-se/.test(r.out) && readLockFile()?.version === '9.9.9', r.out);
  r = release(['1.1.0', '--prepare']);
  check('--prepare with a live holder: refused naming the holder, nothing committed', r.status === 2 && /release lock is held: .*release 9\.9\.9 by session other-se/.test(r.out) && readLockFile()?.version === '9.9.9' &&
    sh(work, ['log', '-1', '--format=%s']) === 'Add a feature (#3)', r.out);
  plantLock({ version: '1.0.7', session: 'dead-session-123456', pid: DEAD_PID, phase: 'checks' });
  r = release(['1.1.0', '--prepare', '--dry-run']);
  check('--prepare --dry-run with a dead holder: says it would take it over, leaves it', r.status === 0 && /would be taken over/.test(r.out) && readLockFile()?.version === '1.0.7', r.out);

  r = release(['1.1.0', '--prepare', '--dry-run']);
  check('--prepare --dry-run: exit 0, plan printed, nothing committed, no PR created or edited', r.status === 0 && /Dry run/.test(r.out) && sh(work, ['log', '-1', '--format=%s']) === 'Add a feature (#3)' && !r.calls.some((c) => ['pr edit', 'pr create'].includes(ghSub(c))), r.out);
  check('--prepare runs gh as the --gh-user account (token from gh auth token)', r.calls[0] && ghSub(r.calls[0]) === 'auth token' && r.calls.filter((c) => c.args[0] !== 'auth').every((c) => c.token === 'tok-selftest-0000'), r.calls);
  }

  if (want('4')) {
  plantLock({ version: '1.0.7', session: 'dead-session-123456', pid: DEAD_PID, phase: 'checks' });

  r = release(['1.1.0', '--prepare'], { STUB_CI: 'missing-then-failure' });
  check('--prepare with red CI: release commit pushed to stage, no PR, says how to resume', r.status === 2 && /CI failed/.test(r.out) && /rerun this command to resume/.test(r.out) &&
    originRev('refs/heads/stage') === sh(work, ['rev-parse', 'HEAD']) && sh(work, ['log', '-1', '--format=%s']) === 'Release 1.1.0' && !r.calls.some((c) => ['pr edit', 'pr create'].includes(ghSub(c))), r.out);
  check('--prepare still polls for mandatory CI after the push',
    r.calls.filter((c) => ghSub(c) === 'run list' && c.args.includes(originRev('refs/heads/stage'))).length === 2, r.calls);
  check('prepare timings report successful push and failed release CI, with evidence unreached',
    timing(r, 'Stage push: pushed (0.125 s)') && timing(r, 'Release CI wait: failed (0.125 s)') &&
    !r.out.includes('  Evidence:'), r.out);
  check('--prepare took over the dead holder\'s lock (tombstoned in old/) and holds it in phase pushed after the push',
    readLockFile()?.version === '1.1.0' && readLockFile()?.phase === 'pushed' && readLockFile()?.session === 'selftest-session-0001' && fs.readdirSync(path.join(path.dirname(lockFile), 'old')).length >= 1 && /taken over from release 1\.0\.7/.test(r.out), { lock: readLockFile(), out: r.out });
  const changelog = fs.readFileSync(path.join(work, 'CHANGELOG.md'), 'utf8');
  check('the release commit dates the section and opens a new Unreleased', /## Unreleased\n\n## 1\.1\.0 \(\d{4}-\d\d-\d\d\)\n\n- A change\./.test(changelog) && JSON.parse(fs.readFileSync(path.join(work, 'package.json'), 'utf8')).version === '1.1.0', changelog);
  check('the release commit ends the dated section with the upgrade-notes pointer (None. for "None." steps)', /- \*\*Fixed:\*\* Login loop[^\n]*\n\n### Upgrade notes\n\nNone\.\n\n## 1\.0\.0/.test(changelog), changelog);
  const relFiles = sh(work, ['show', '--name-status', '--format=', 'HEAD']).split('\n').map((l) => l.split('\t').pop()).sort();
  check('the release commit holds package.json, CHANGELOG.md, changelog/1.1.0.md and a new changelog/unreleased.md', relFiles.join() === 'CHANGELOG.md,changelog/1.1.0.md,changelog/unreleased.md,package.json', relFiles);
  const relFile = fs.readFileSync(path.join(work, 'changelog', '1.1.0.md'), 'utf8');
  check('changelog/1.1.0.md is the old unreleased.md with a dated heading', /^# Dodd core 1\.1\.0 \(\d{4}-\d\d-\d\d\)\n\nA summary\./.test(relFile) && /## Upgrade steps\n\nNone\.\n$/.test(relFile), relFile);
  const freshFile = fs.readFileSync(path.join(work, 'changelog', 'unreleased.md'), 'utf8');
  check('the fresh changelog/unreleased.md comes from the template, with empty steps', freshFile.startsWith('# Dodd core, unreleased\n\n<One-paragraph summary.>') && /## Upgrade steps\n\n<!--/.test(freshFile) && !freshFile.includes('A change, in detail'), freshFile);

  r = release(['1.1.0', '--prepare'], { LEAK_SCAN_DENYLIST: 'tester' });
  const create = r.calls.find((c) => ghSub(c) === 'pr create');
  check('--prepare rerun: resumes and opens the PR stage -> main', r.status === 0 && /resuming/.test(r.out) && !!create && /Release PR: https:\/\/github\.com\/o\/r\/pull\/9/.test(r.out), r.out);
  check('prepare resume reports the skipped push, actual CI wait and skipped evidence checks',
    ['Release commit: skipped (resuming an existing commit)', 'Stage push: skipped (release commit already on remote stage)',
      'Release CI wait: passed (0.125 s)', 'Evidence: doctor not run, prod plan not run, smoke not run (0.125 s)',
      'Release PR: posted (0.125 s)'].every((line) => timing(r, line)), r.out);
  const arg = (c, n) => c.args[c.args.indexOf(n) + 1];
  check('the PR: --base main --head stage, title, assignee = the gh account', create && arg(create, '--base') === 'main' && arg(create, '--head') === 'stage' && arg(create, '--title') === 'Release 1.1.0' && arg(create, '--assignee') === 'tester' && arg(create, '--repo') === 'o/r', create?.args);
  check('the PR body: CI evidence, skipped notes, the commits, the finish command', create?.body && /CI on the release commit [0-9a-f]{7} \| ok/.test(create.body) && /\| NOT RUN \| no installed core at/.test(create.body) &&
    /Add a feature \(#3\)/.test(create.body) && create.body.includes('`node ops/scripts/release.mjs 1.1.0 --finish`') &&
    !create.body.includes('tester'), create?.body);
  check('the local continuation keeps the explicit account', r.out.includes('node ops/scripts/release.mjs 1.1.0 --finish --gh-user tester'), r.out);
  check('the PR body previews the release notes: short title and PR, no release PR yet', create?.body && create.body.includes('GitHub release notes (preview') && create.body.includes('- Login loop (#3)') && !/\(release\)/.test(create.body), create?.body);
  check('CI was read for the release commit', r.calls.some((c) => ghSub(c) === 'run list' && c.args.includes(sh(work, ['rev-parse', 'HEAD']))), r.calls.map((c) => c.args.join(' ')));

  check('after the PR: the lock is in phase pr-open with its URL; one hold notice for 1.1.0 since the aborted try (the resume did not repeat it)',
    readLockFile()?.phase === 'pr-open' && readLockFile()?.prUrl === 'https://github.com/o/r/pull/9' && noticeLines().slice(noticeLines().findLastIndex((n) => n.kind === 'release.done') + 1).filter((n) => n.kind === 'release.hold' && n.data.version === '1.1.0').length === 1, { lock: readLockFile(), notices: noticeLines() });

  r = release(['1.1.0', '--prepare'], { STUB_PR_OPEN: '1', STUB_PR_TITLE: 'Release 1.1.0' });
  check('--prepare with its own PR already open: refreshes its body, never retitles, creates no other', r.status === 0 && r.calls.some((c) => ghSub(c) === 'pr edit' && c.args[2] === '7' && c.args.includes('--body-file') && !c.args.includes('--title')) && !r.calls.some((c) => ghSub(c) === 'pr create'), r.calls.map((c) => c.args.join(' ')));

  // The outward leak gate (refuseLeaks): a denylisted term only the PR text carries (the checkout does not,
  // so the denylist scan of the checkout passes) stops --prepare before any PR call.
  r = release(['1.1.0', '--prepare'], { STUB_PR_OPEN: '1', STUB_PR_TITLE: 'Release 1.1.0', LEAK_SCAN_DENYLIST: 'no installed core at' });
  check('--prepare with a denylisted term in the PR body: refused by the leak scan, no PR created or edited',
    r.status === 2 && /the leak scan refuses the release PR body .*nothing was posted/.test(r.out) && /\(denylisted term\)/.test(r.out) &&
    !r.calls.some((c) => ['pr edit', 'pr create'].includes(ghSub(c))), r.out);

  // ---------- --finish
  r = release(['1.1.0', '--finish']);
  check('--finish before the merge: refused (main is not a merge commit)', r.status === 2 && /not a merge commit/.test(r.out) && !originRev('refs/tags/v1.1.0'), r.out);

  // A squash merge (one parent) is refused the same way.
  sh(seed, ['fetch', '-q', 'origin']);
  sh(seed, ['switch', '-q', 'main']);
  sh(seed, ['reset', '-q', '--hard', 'origin/main']);
  sh(seed, ['switch', '-q', '-c', 'squashed']);
  sh(seed, ['merge', '-q', '--squash', 'origin/stage']);
  sh(seed, ['commit', '-q', '-m', 'Release 1.1.0 (#9)']);
  const squash = releaseMerge(gitIn(seed), { ref: 'squashed', stageRef: 'origin/stage', version: '1.1.0' });
  check('releaseMerge: a squash merge is refused', squash.problems.some((p) => /not a merge commit/.test(p)), squash);
  sh(seed, ['switch', '-q', 'main']);
  sh(seed, ['switch', '-q', '-c', 'extra']);
  sh(seed, ['merge', '-q', '--no-ff', '--no-commit', 'origin/stage']);
  put(path.join(seed, 'sneaky.txt'), 'not on stage\n');
  sh(seed, ['add', 'sneaky.txt']);
  sh(seed, ['commit', '-q', '-m', 'Merge with an extra file']);
  const extra = releaseMerge(gitIn(seed), { ref: 'extra', stageRef: 'origin/stage', version: '1.1.0' });
  check('releaseMerge: a merge with content that is not on stage is refused', extra.problems.length === 1 && /not the same content|does not have the same content/.test(extra.problems[0]), extra);
  const wrong = releaseMerge(gitIn(seed), { ref: 'extra', stageRef: 'origin/stage', version: '1.2.0' });
  check('releaseMerge: another version is refused', wrong.problems.some((p) => /not "Release 1\.2\.0"/.test(p)) && wrong.problems.some((p) => /says 1\.1\.0, not 1\.2\.0/.test(p)), wrong);

  // The real merge: GitHub's "Create a merge commit".
  sh(seed, ['switch', '-q', 'main']);
  sh(seed, ['merge', '-q', '--no-ff', 'origin/stage', '-m', 'Merge pull request #9 from o/stage']);
  sh(seed, ['push', '-q', 'origin', 'main']);
  const mergeSha = sh(seed, ['rev-parse', 'HEAD']);

  r = release(['1.1.0', '--finish'], { STUB_CI: 'failure' });
  check('--finish with red CI on main: refused, no tag', r.status === 2 && /CI failed on/.test(r.out) && !originRev('refs/tags/v1.1.0'), r.out);
  check('finish timings report failed CI and leave publication unreached',
    timing(r, 'Finish CI wait: failed (0.125 s)') && !r.out.includes('  Publication:'), r.out);
  for (const [stub, outcome] of [['error', 'error'], ['none', 'timeout']]) {
    r = release(['1.1.0', '--finish', '--ci-timeout', '0.000001'], { STUB_CI: stub });
    check(`finish timings distinguish CI ${outcome} and stop before publication`,
      r.status === 2 && timing(r, `Finish CI wait: ${outcome} (0.125 s)`) && !r.out.includes('  Publication:') &&
      !originRev('refs/tags/v1.1.0'), r.out);
  }
  // CI on the merge still runs: the release commit and its PR passed with the same content, so there is nothing to wait for.
  const tested = { STUB_TESTED: sh(seed, ['rev-parse', `${mergeSha}^2`]), STUB_CI: 'running' };
  const noWait = ['1.1.0', '--finish', '--dry-run', '--ci-timeout', '0.000001'];
  r = release(noWait, tested);
  check('--finish while CI on the merge runs, the release commit and its PR green: goes on, names the run to look at',
    r.status === 0 && /not waiting: the same content passed CI/.test(r.out) && r.out.includes('https://ci.example/run/2') && !/CI passed/.test(r.out) &&
    timing(r, 'Finish CI wait: not waited for, the release commit passed (0.125 s)'), r.out);
  r = release(noWait, { ...tested, STUB_CI: 'failure' });
  check('--finish with red CI on the merge: refused also when the release commit is green', r.status === 2 && /CI failed on/.test(r.out), r.out);
  r = release(noWait, { ...tested, STUB_CI: 'failure-and-running' });
  check('--finish with one red run on the merge while another one goes: refused at once', r.status === 2 && /CI failed on/.test(r.out), r.out);
  r = release(noWait, { ...tested, STUB_CI: 'rerun' });
  check('--finish while a run on the merge is run again: waits for it, also when the release commit is green', r.status === 2 && /did not finish in/.test(r.out), r.out);
  r = release(noWait, { ...tested, STUB_CI: 'unlisted' });
  check('--finish before the run on the merge is listed: goes on, names the checks of the merge',
    r.status === 0 && r.out.includes(`https://github.com/o/r/commit/${mergeSha}/checks`), r.out);
  for (const [why, env] of [
    ['the release PR has no CI run', { STUB_TESTED_PR: 'none' }], ['the release PR\'s CI failed', { STUB_TESTED_PR: 'failure' }],
    ['a command was skipped on stage', { STUB_REUSE: 'skipped-step' }], ['the stage run is missing', { STUB_REUSE: 'missing' }],
  ]) {
    r = release(noWait, { ...tested, ...env });
    check(`--finish while CI on the merge runs and ${why}: waits for it as before`, r.status === 2 && /did not finish in/.test(r.out), r.out);
  }

  r = release(['1.1.0', '--finish', '--dry-run']);
  check('--finish --dry-run: plan, no tag, no release call', r.status === 0 && /fast-forward origin\/stage/.test(r.out) && !originRev('refs/tags/v1.1.0') && !r.calls.some((c) => c.args[0] === 'release'), r.out);
  check('finish dry-run timings show main CI actually checked and publication skipped',
    r.out.includes('== finish timings (dry run)') && timing(r, 'Finish CI wait: passed (0.125 s)') &&
    timing(r, 'Publication: skipped (dry run)'), r.out);
  check('--finish --dry-run: says it would remove the lock, and leaves it', /remove the local release lock/.test(r.out) && readLockFile()?.version === '1.1.0', r.out);

  // The same gate in --finish: the tag message (the full section) carries a denylisted term, so nothing is tagged or released.
  r = release(['1.1.0', '--finish'], { LEAK_SCAN_DENYLIST: 'reloads forever' });
  check('--finish with a denylisted term in the CHANGELOG section: refused by the leak scan, no tag, no release call',
    r.status === 2 && /the leak scan refuses the CHANGELOG section for 1\.1\.0 \(the tag message\).*nothing was posted/.test(r.out) && !r.out.includes('reloads forever') &&
    !originRev('refs/tags/v1.1.0') && !r.calls.some((c) => c.args[0] === 'release'), r.out);

  // A release from before: its workflow starts on the published release, so a draft would wait for ever.
  const before = path.join(tmp, 'before'), beforeOrigin = path.join(tmp, 'before.git');
  sh(tmp, ['clone', '-q', origin, before]);
  sh(before, ['switch', '-q', '-c', 'stage', `${mergeSha}^2`]);
  put(path.join(before, '.github', 'workflows', 'release-artifacts.yml'), 'on:\n  release:\n    types: [published]\njobs: {}\n');
  sh(before, ['commit', '-q', '-a', '--amend', '--no-edit']);
  sh(before, ['switch', '-q', '-C', 'main', `${mergeSha}^1`]);
  sh(before, ['merge', '-q', '--no-ff', 'stage', '-m', 'Merge pull request #9 from o/stage']);
  sh(tmp, ['clone', '-q', '--bare', before, beforeOrigin]);
  sh(before, ['remote', 'set-url', 'origin', beforeOrigin]);
  r = release(['1.1.0', '--finish', '--dir', before, '--accept-skipped', 'doctor,upgrade-plan,smoke,packs']);
  check('--finish of a release whose workflow does not start on a tag: refused before the tag, no draft',
    r.status === 2 && /does not start on a tag/.test(r.out) && sh(beforeOrigin, ['tag', '-l']) === '' && !r.calls.some((c) => c.args[0] === 'release'), r.out);

  const bundleDir = path.join(tmp, 'bundle');
  r = release(['1.1.0', '--finish', '--bundle', bundleDir]);
  check('--finish: exit 0', r.status === 0, r.out);
  check('finish timings report publication with no snapshot targets',
    timing(r, 'Publication: completed (tag created, release published, snapshots skipped without targets) (0.125 s)'), r.out);
  check('--finish: the release lock is removed and release.done is written', !fs.existsSync(lockFile) && noticeLines().at(-1)?.kind === 'release.done' && noticeLines().at(-1)?.data.version === '1.1.0' && !noticeLines().at(-1)?.data.aborted, { notices: noticeLines(), out: r.out });
  check('--finish: tag v1.1.0 on the merge commit, annotated, pushed', originRev('refs/tags/v1.1.0^{commit}') === mergeSha && execFileSync('git', ['--git-dir', origin, 'cat-file', '-t', 'v1.1.0'], { encoding: 'utf8' }).trim() === 'tag', r.out);
  const relCall = r.calls.find((c) => ghSub(c) === 'release create' && c.args[2] === 'v1.1.0');
  check('--finish: makes a draft, never a public release', relCall?.args.includes('--draft') && !relCall.args.includes('--latest') &&
    !r.calls.some((c) => c.args[0] === 'release' && c.args.some((a) => /^--draft=false/.test(a))), r.calls.map((c) => c.args.join(' ')));
  check('--finish: waits for the workflow and says that the release is out', /v1\.1\.0 is published: https/.test(r.out) && !/WITHOUT files for Macs/.test(r.out) && r.out.indexOf('fast-forwarded to') < r.out.indexOf('is published'), r.out);
  check('--finish: the release notes are the short format, not the changelog section',
    relCall?.notes && relCall.notes.includes('### Changes') && relCall.notes.includes('**Changed**\n- A change.') && relCall.notes.includes('**Fixed**\n- Login loop (#3)') &&
    relCall.notes.includes('### Upgrade notes\nNone.') && relCall.notes.includes('#3 · #9 (release)') && relCall.notes.includes('**Full changelog:** v1.1.0') && !relCall.notes.includes('reloads forever'), relCall?.notes);
  check('--finish: the tag message keeps the full changelog section', /reloads forever/.test(execFileSync('git', ['--git-dir', origin, 'tag', '-l', '--format=%(contents)', 'v1.1.0'], { encoding: 'utf8' })));
  check('--finish: origin/stage fast-forwarded to main', originRev('refs/heads/stage') === mergeSha, r.out);
  check('--finish --bundle: the bundle carries main with the tags (upgrade.mjs --from checks tags against it)', /refs\/remotes\/origin\/main/.test(execFileSync('git', ['bundle', 'list-heads', path.join(bundleDir, 'dodd-core-1.1.0.bundle')], { encoding: 'utf8' })));
  check('--finish --bundle: bundle and UPGRADE.md written', fs.existsSync(path.join(bundleDir, 'dodd-core-1.1.0.bundle')) && /upgrade\.mjs --from/.test(fs.readFileSync(path.join(bundleDir, 'UPGRADE.md'), 'utf8')));
  check('--finish never pushes main', originRev('refs/heads/main') === mergeSha);

  r = release(['1.1.0', '--finish', '--no-publish']);
  check('--finish rerun: safe (tag reused, stage already level, the published release left as it is)', r.status === 0 && /already at/.test(r.out) && /published already: left as it is/.test(r.out) && !r.calls.some((c) => ['release create', 'release edit'].includes(ghSub(c))), r.out);
  check('finish rerun reports tag reuse and explicitly disabled snapshots',
    timing(r, 'Publication: completed (tag reused, release published, snapshots skipped by --no-publish) (0.125 s)'), r.out);

  // ---------- the build stops: the release stays a draft, and the same command goes on
  releaseIs('v1.1.0', { isDraft: true, assets: [] });
  r = release(['1.1.0', '--finish'], { STUB_BUILD: 'red', DODD_RELEASE_PUBLISH_REPOS: 'o/never-reached' });
  check('--finish with a red Mac: exit 1, says the tag, the draft, the red job and how to go on',
    r.status === 1 && /v1\.1\.0 is NOT published/.test(r.out) && /draft/.test(r.out) && /red: mac \(darwin-x64\): failure/.test(r.out) &&
    /gh run rerun 77 --failed --repo o\/r/.test(r.out) && /--ref v1\.1\.0 -f "what=publish without Mac"/.test(r.out) && /release\.mjs 1\.1\.0 --finish --gh-user tester/.test(r.out), r.out);
  check('--finish with a red Mac: no snapshot goes out', timing(r, 'Publication: failed (tag reused, release not published, snapshots waiting for the release) (0.125 s)') && !/Publish to the release repo/.test(r.out), r.out);
  r = release(['1.1.0', '--finish', '--accept-skipped', 'smoke', '--release-timeout', '0.000001'], { STUB_BUILD: 'going' });
  check('--finish past its time limit: says that the run still goes, and the command to go on keeps its options',
    r.status === 1 && /run\/77 still goes/.test(r.out) && /--finish --gh-user tester --accept-skipped smoke .*--release-timeout 0\.000001/.test(r.out), r.out);
  r = release(['1.1.0', '--finish', '--release-timeout', '0.000001'], { STUB_BUILD: 'none' });
  check('--finish without a run: says how to start one', r.status === 1 && /no run of release-artifacts\.yml/.test(r.out) && /what=publish"/.test(r.out), r.out);
  r = release(['1.1.0', '--finish']);
  check('--finish again after the repair: goes on with the same tag and draft, and ends green',
    r.status === 0 && /updated \(it existed\)/.test(r.out) && r.calls.some((c) => ghSub(c) === 'release edit') && /v1\.1\.0 is published/.test(r.out), r.out);
  releaseIs('v1.1.0', { isDraft: false, assets: [] });
  r = release(['1.1.0', '--finish'], { STUB_BUILD: 'red' });
  check('--finish finds a public release without files: says so first, with the way back to a draft', r.status === 1 && /v1\.1\.0 is PUBLIC, but without its files/.test(r.out) && /--draft=true/.test(r.out), r.out);

  // ---------- stage moved on after the release commit: no fast-forward
  sh(work, ['fetch', '-q', 'origin']);
  sh(work, ['merge', '-q', '--ff-only', 'origin/stage']);
  sh(seed, ['fetch', '-q', 'origin']);
  sh(seed, ['switch', '-q', 'stage']);
  sh(seed, ['reset', '-q', '--hard', 'origin/stage']);
  put(path.join(seed, 'CHANGELOG.md'), fs.readFileSync(path.join(seed, 'CHANGELOG.md'), 'utf8').replace('## Unreleased\n', '## Unreleased\n\n- Second change.\n'));
  sh(seed, ['commit', '-q', '-am', 'Second change (#11)']);
  sh(seed, ['push', '-q', 'origin', 'stage']);
  sh(work, ['pull', '-q', '--ff-only']);
  r = release(['1.2.0', '--prepare', '--dry-run']);
  check('second cycle: the fresh unreleased.md the last release left is refused until its steps are written', r.status === 2 && /are empty/.test(r.out), r.out);
  const STEPS2 = '- **Before:** stop the dashboard.\n- **Automatic:** migration 0042.\n- **After:** restart open sessions.\n- **Optional:** nothing.\n- **Verify:** doctor.';
  // The second change writes its entry as a changelog fragment, not in changelog/unreleased.md.
  put(path.join(seed, 'changelog', 'unreleased', '2026-12-10-second-change.md'),
    `---\ntype: Fixed\nsummary: "Second change — it is fixed."\n---\n\n## What changed\nThe second change, in detail.\n\n## Upgrade steps\n${STEPS2}\n`);
  sh(seed, ['add', '-A']);
  sh(seed, ['commit', '-q', '-m', 'Fragment for the second change (#11)']);
  sh(seed, ['push', '-q', 'origin', 'stage']);
  sh(work, ['pull', '-q', '--ff-only']);
  r = release(['1.2.0', '--prepare']);
  check('second cycle: --prepare 1.2.0 from a stage that contains main', r.status === 0, r.out);
  const create2 = r.calls.find((c) => ghSub(c) === 'pr create');
  check('second cycle: the release PR body has the file\'s upgrade steps', create2?.body?.includes('## Upgrade notes') && create2.body.includes('- **Automatic:** migration 0042.'), create2?.body);
  const relFiles2 = sh(work, ['show', '--name-status', '--no-renames', '--format=', 'HEAD']).split('\n').filter(Boolean).sort().join('|');
  check('second cycle: the release commit removes the fragment and the old unreleased.md and adds changelog/1.2.0.md',
    relFiles2 === 'A\tchangelog/1.2.0.md|D\tchangelog/unreleased.md|D\tchangelog/unreleased/2026-12-10-second-change.md|M\tCHANGELOG.md|M\tpackage.json', relFiles2);
  const log2 = fs.readFileSync(path.join(work, 'CHANGELOG.md'), 'utf8');
  check('second cycle: the fragment is a line of the dated section, after the line already under Unreleased',
    /## 1\.2\.0 \(\d{4}-\d\d-\d\d\)\n\n- Second change\.\n\n- \*\*Fixed:\*\* Second change — it is fixed\.\n\n### Upgrade notes/.test(log2), log2);
  const file2 = fs.readFileSync(path.join(work, 'changelog', '1.2.0.md'), 'utf8');
  check('second cycle: changelog/1.2.0.md has the fragment\'s details and steps in the release-file format',
    /^# Dodd core 1\.2\.0 \(\d{4}-\d\d-\d\d\)\n\n1 change: 1 fixed\.\n\n## What changed\n\nThe second change, in detail\.\n\n## Upgrade steps\n\n- \*\*Before:\*\* stop the dashboard\.\n/.test(file2) && file2.endsWith('- **Verify:** doctor.\n'), file2);
  check('second cycle: the dated section points to changelog/1.2.0.md at its tag', fs.readFileSync(path.join(work, 'CHANGELOG.md'), 'utf8').includes('### Upgrade notes\n\nSee [`changelog/1.2.0.md`](https://github.com/o/r/blob/v1.2.0/changelog/1.2.0.md) for the steps'));
  sh(seed, ['fetch', '-q', 'origin']);
  sh(seed, ['switch', '-q', 'main']);
  sh(seed, ['merge', '-q', '--no-ff', 'origin/stage', '-m', 'Merge pull request #12 from o/stage']);
  sh(seed, ['push', '-q', 'origin', 'main']);
  sh(seed, ['switch', '-q', 'stage']);
  sh(seed, ['reset', '-q', '--hard', 'origin/stage']);
  put(path.join(seed, 'late.txt'), 'merged after the release commit\n');
  sh(seed, ['add', 'late.txt']);
  sh(seed, ['commit', '-q', '-m', 'Late feature (#13)']);
  sh(seed, ['push', '-q', 'origin', 'stage']);
  const stageMoved = originRev('refs/heads/stage');
  r = release(['1.2.0', '--finish']);
  check('--finish when stage moved on: tag and release done, stage left alone, exit 1 with the merge advice',
    r.status === 1 && !!originRev('refs/tags/v1.2.0') && originRev('refs/heads/stage') === stageMoved && /cannot be fast-forwarded/.test(r.out) && /--base stage --head main/.test(r.out), r.out);
  check('finish timings report partial publication as failed',
    timing(r, 'Publication: failed (tag created, release published, snapshots skipped without targets) (0.125 s)') &&
    timing(r, 'Total: failed, exit 1 (0.625 s)'), r.out);
  const rel2 = r.calls.find((c) => ghSub(c) === 'release create' && c.args[2] === 'v1.2.0');
  check('--finish 1.2.0: the release page shows the file\'s upgrade steps and links the file at the tag',
    rel2?.notes?.includes('### Upgrade notes\n- **Before:** stop the dashboard.') && rel2.notes.includes('Details: [`changelog/1.2.0.md`](https://github.com/o/r/blob/v1.2.0/changelog/1.2.0.md)'), rel2?.notes);

  // Main comes into stage by a pull request; a second --finish then finds it there.
  sh(seed, ['fetch', '-q', 'origin']);
  sh(seed, ['merge', '-q', '--no-ff', 'origin/main', '-m', 'Merge main into stage after 1.2.0']);
  const merged = sh(seed, ['rev-parse', 'HEAD']);
  sh(seed, ['push', '-q', 'origin', `${merged}:refs/heads/stage`]);
  r = release(['1.2.0', '--finish']);
  check('--finish again when stage has moved on and contains the merge: nothing to repair, exit 0', r.status === 0 && /already contains/.test(r.out) && originRev('refs/heads/stage') === merged, r.out);
  sh(seed, ['push', '-q', '--force', 'origin', `${stageMoved}:refs/heads/stage`]);

  // The next --prepare refuses until main is brought into stage.
  sh(work, ['fetch', '-q', 'origin']);
  sh(work, ['merge', '-q', '--ff-only', 'origin/stage']);
  r = release(['1.3.0', '--prepare']);
  check('--prepare while main has a merge stage lacks: refused with the fix', r.status === 2 && /has commits that stage does not/.test(r.out), r.out);
  }
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(`${passed}/${passed + failed} release checks passed`);
process.exit(failed ? 1 : 0);
