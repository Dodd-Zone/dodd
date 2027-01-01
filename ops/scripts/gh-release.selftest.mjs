#!/usr/bin/env node
// Self-test for the GitHub side of release.mjs (ops/scripts/lib/gh-release.mjs):
// the account it runs as and the GitHub release it makes. gh is a stub script
// (DODD_GH_BIN) that records each call, so nothing reaches GitHub.
//
//   node ops/scripts/gh-release.selftest.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resetGhTokens } from '../../packages/core-lib/src/gh-accounts.mjs';
import { draftGithubRelease, ghReleaseArgs, releaseGhAccount, releaseGhEnv, releaseStandLines, rerunCommand, waitForRelease } from './lib/gh-release.mjs';
import { check, failed, passed } from '../../packages/core-lib/src/selftest-check.mjs';

const TOKEN = 'fake-token-gr-0000';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gh-release-selftest-'));
const stub = path.join(tmp, 'gh-stub.mjs');
const log = path.join(tmp, 'calls.jsonl');
// The stub: records argv, whether GH_TOKEN was set, and the notes file's text.
// STUB_RELEASE: "exists" (view finds a draft), "published" (view finds it public) or "missing" (view says not found);
// STUB_FAIL: a subcommand ("create", "edit", "view", "auth") that fails.
fs.writeFileSync(stub, [
  "import fs from 'node:fs';",
  'const args = process.argv.slice(2);',
  "const nf = args.indexOf('--notes-file');",
  "const notes = nf >= 0 && fs.existsSync(args[nf + 1]) ? fs.readFileSync(args[nf + 1], 'utf8') : null;",
  "fs.appendFileSync(process.env.STUB_LOG, JSON.stringify({ args, token: process.env.GH_TOKEN || null, notes }) + '\\n');",
  "const sub = args[0] === 'release' ? args[1] : args[0];",
  "if (process.env.STUB_FAIL === sub) { process.stderr.write(`HTTP 502: stub failure on ${sub}\\n`); process.exit(1); }",
  `if (args[0] === 'auth') { process.stdout.write('${TOKEN}\\n'); process.exit(0); }`,
  "if (args[0] === 'release' && args[1] === 'view') {",
  "  const s = process.env.STUB_RELEASE;",
  "  if (['exists', 'published'].includes(s)) { process.stdout.write(JSON.stringify({ tagName: 'v1.2.3', isDraft: s === 'exists' })); process.exit(0); }",
  "  process.stderr.write('release not found\\n'); process.exit(1);",
  '}',
  'process.exit(0);',
].join('\n'));

const baseEnv = () => {
  const env = { ...process.env, DODD_GH_BIN: stub, STUB_LOG: log };
  delete env.GH_TOKEN;
  delete env.GITHUB_TOKEN;
  delete env.DODD_GH_ACCOUNTS;
  delete env.STUB_FAIL;
  delete env.STUB_RELEASE;
  return env;
};
const calls = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
const reset = () => {
  fs.rmSync(log, { force: true });
  resetGhTokens();
};
const NOTES = '### Features\n\n- A thing.\n';
const opts = (env, extra = {}) => ({ repo: 'dodd-zone/dodd', version: '1.2.3', title: 'Dodd 1.2.3', notes: NOTES, env, ...extra });

// ---------- the account
check('--gh-user wins over everything', releaseGhAccount({ flagUser: 'me', repo: 'dodd-zone/dodd', env: { GH_TOKEN: 'x', DODD_GH_ACCOUNTS: 'dodd-zone=other' } }).user === 'me');
const mapped = releaseGhAccount({ repo: 'dodd-zone/dodd', env: { DODD_GH_ACCOUNTS: 'Dodd-Zone=personal' } });
check('DODD_GH_ACCOUNTS maps the origin owner', mapped.user === 'personal' && /DODD_GH_ACCOUNTS/.test(mapped.source), mapped);
check('an unmapped owner falls to the active account, said so', releaseGhAccount({ repo: 'x/y', env: { DODD_GH_ACCOUNTS: 'dodd-zone=personal' } }).user === null);
check('GH_TOKEN in the environment beats DODD_GH_ACCOUNTS (as everywhere)', releaseGhAccount({ repo: 'dodd-zone/dodd', env: { GH_TOKEN: 't', DODD_GH_ACCOUNTS: 'dodd-zone=personal' } }).source.startsWith('GH_TOKEN'));

reset();
const env1 = releaseGhEnv('me-personal', { ...baseEnv(), GH_TOKEN: 'ambient', GITHUB_TOKEN: 'ambient2' });
const authCall = calls()[0];
check('a named account: its token is looked up with gh auth token --user', authCall?.args.join(' ') === 'auth token --user me-personal' && authCall.token === null, authCall);
check('a named account: GH_TOKEN is that token, GITHUB_TOKEN dropped', env1.GH_TOKEN === TOKEN && !('GITHUB_TOKEN' in env1));
check('no named account: the environment is unchanged and gh is not called', (reset(), releaseGhEnv(null, baseEnv()).GH_TOKEN === undefined && calls().length === 0));
reset();
let err = null;
try {
  releaseGhEnv('nobody', { ...baseEnv(), STUB_FAIL: 'auth' });
} catch (e) {
  err = e;
}
check('a named account without a token is an error naming it, before anything else', err && /nobody/.test(err.message) && /Nothing was changed/.test(err.message), err?.message);

// ---------- the release
reset();
const created = draftGithubRelease(opts({ ...baseEnv(), STUB_RELEASE: 'missing', GH_TOKEN: TOKEN }, { user: 'me-personal' }));
const c = calls();
const create = c.find((x) => x.args[1] === 'create');
check('a missing release is created', created.ok && created.action === 'create' && c[0].args[1] === 'view' && !!create, c.map((x) => x.args.slice(0, 2).join(' ')));
check('create makes a draft: the tag, repo, --verify-tag, title and notes file, never --latest',
  create && create.args.slice(0, 5).join(' ') === 'release create v1.2.3 --repo dodd-zone/dodd' && create.args.includes('--verify-tag') && create.args.includes('--draft') && !create.args.includes('--latest') &&
  create.args[create.args.indexOf('--title') + 1] === 'Dodd 1.2.3', create?.args);
check('the notes are the text passed in, unchanged', create?.notes === NOTES, create?.notes);
check('the account token reaches every gh call', c.every((x) => x.token === TOKEN));
check('the notes file is removed after a success', created.notesFile === null && !fs.existsSync(create.args[create.args.indexOf('--notes-file') + 1]));

reset();
const edited = draftGithubRelease(opts({ ...baseEnv(), STUB_RELEASE: 'exists' }));
const e2 = calls();
check('an existing release is edited, not created again', edited.ok && edited.action === 'edit' && e2.some((x) => x.args[1] === 'edit') && !e2.some((x) => x.args[1] === 'create'), e2.map((x) => x.args[1]));
check('edit brings the title and notes, and publishes nothing', e2.find((x) => x.args[1] === 'edit')?.notes === NOTES && !e2.find((x) => x.args[1] === 'edit').args.some((a) => /^--(latest|draft)/.test(a)), e2);

reset();
const out = draftGithubRelease(opts({ ...baseEnv(), STUB_RELEASE: 'published' }));
check('a release that is out is left as it is', out.ok && out.action === 'published' && out.notesFile === null && calls().length === 1, [out, calls()]);

reset();
const plan = draftGithubRelease(opts(baseEnv(), { dryRun: true, user: 'me-personal' }));
check('dry run: no gh call at all', calls().length === 0);
check('dry run: the plan is the create command, as the account', plan.action === 'plan' && plan.command.startsWith('GH_TOKEN=$(gh auth token --user me-personal) gh release create v1.2.3 --repo dodd-zone/dodd --verify-tag'), plan.command);

reset();
const bad = draftGithubRelease(opts({ ...baseEnv(), STUB_RELEASE: 'missing', STUB_FAIL: 'create', GH_TOKEN: TOKEN }, { user: 'me-personal' }));
check('a failed create is reported, not thrown', !bad.ok && bad.action === 'create' && /stub failure on create/.test(bad.error), bad);
check('the failure keeps the notes file for the rerun', bad.notesFile && fs.readFileSync(bad.notesFile, 'utf8') === NOTES);
check('the rerun command names the account lookup, never the token', bad.command.includes('GH_TOKEN=$(gh auth token --user me-personal) gh release create v1.2.3') && bad.command.includes(bad.notesFile.includes(' ') ? `"${bad.notesFile}"` : bad.notesFile) && !bad.command.includes(TOKEN), bad.command);

reset();
const viewBad = draftGithubRelease(opts({ ...baseEnv(), STUB_FAIL: 'view' }));
check('a view that fails for another reason (auth, network) does not try to create', !viewBad.ok && viewBad.action === 'view' && !calls().some((x) => x.args[1] === 'create'), viewBad);

check('rerunCommand quotes arguments with spaces', rerunCommand(ghReleaseArgs({ action: 'create', repo: 'o/r', version: '1.0.0', title: 'Dodd 1.0.0', notesFile: 'n.md' })) === 'gh release create v1.0.0 --repo o/r --verify-tag --draft --title "Dodd 1.0.0" --notes-file n.md');

// ---------- the wait for the workflow, with a clock of its own
const SHA = 'a'.repeat(40);
const RUN = { databaseId: 7, status: 'completed', conclusion: 'success', event: 'push', headBranch: 'v1.2.3', url: 'https://ci.example/7' };
const FILES = ['dodd-core-1.2.3-linux-x64.tar.gz', 'dodd-core-1.2.3-darwin-arm64.tar.gz', 'SHA256SUMS'];
const draft = { isDraft: true, url: 'https://gh.example/draft', assets: [] };
const isOut = (names = FILES) => ({ isDraft: false, url: 'https://gh.example/v1.2.3', assets: names.map((name) => ({ name })) });
/** Each step is what GitHub says at one look: { runs, release (null: not found), jobs, down }. The last one stays. */
const wait = (steps, more = {}) => {
  let look = -1;
  let clock = 0;
  const said = [];
  const run = (args) => {
    const what = args.slice(0, 2).join(' ');
    if (what === 'run list') look++;
    const s = steps[Math.min(look, steps.length - 1)];
    const ok = (v) => ({ status: 0, stdout: JSON.stringify(v), stderr: '' });
    if (s.down) return { status: 1, stdout: '', stderr: 'HTTP 502: down\n' };
    if (what === 'run list') return args.includes('release-artifacts.yml') && args[args.indexOf('--branch') + 1] === 'v1.2.3' ? ok(s.runs ?? []) : ok([]);
    if (what === 'run view') return ok({ jobs: s.jobs ?? [] });
    if (what === 'release view') return s.release === null ? { status: 1, stdout: '', stderr: 'release not found\n' } : ok(s.release ?? draft);
    return { status: 1, stdout: '', stderr: `unknown: ${what}` };
  };
  const r = waitForRelease({ repo: 'o/r', version: '1.2.3', run, sleep: (ms) => { clock += ms; }, now: () => clock, log: (l) => said.push(l), ...more });
  return { ...r, looks: look + 1, said };
};
const going = { ...RUN, status: 'in_progress', conclusion: '' };
const red = { ...RUN, conclusion: 'failure' };
const MAC = { name: 'mac (darwin-arm64)', status: 'completed', conclusion: 'failure' };
const WIN = { name: 'build (win32-x64)', status: 'completed', conclusion: 'success' };
let w = wait([{}, { runs: [going] }, { runs: [going] }, { runs: [RUN], release: isOut() }]);
check('wait: no run yet, then one that goes, then the release is out with its files', w.state === 'published' && w.mac && w.looks === 4 && w.said.length === 2 && /ci\.example\/7/.test(w.said[1]), w);
check('wait: a release without files for Macs says so', wait([{ runs: [RUN], release: isOut(['dodd-core-1.2.3-linux-x64.tar.gz', 'SHA256SUMS']) }]).mac === false);
w = wait([{ runs: [red], jobs: [WIN, MAC, { name: 'sums', status: 'completed', conclusion: 'skipped' }] }]);
check('wait: a red run ends it at once and names only the red jobs', w.state === 'failed' && w.looks === 1 && w.jobs.length === 1 && w.jobs[0].name === MAC.name && w.jobs[0].state === 'failure', w);
check('wait: a passed run that shows in the release a look later is no failure', wait([{ runs: [RUN] }, { runs: [RUN], release: isOut() }]).state === 'published');
check('wait: a passed run that published nothing (a dry run on the tag) is found', wait([{ runs: [RUN] }]).state === 'failed');
check('wait: a second run that still goes is waited for, though the first is red', wait([{ runs: [{ ...going, databaseId: 9, event: 'workflow_dispatch' }, red] }, { runs: [red], release: isOut() }]).state === 'published');
w = wait([{ runs: [going], jobs: [WIN, { ...MAC, status: 'queued', conclusion: '' }] }], { timeoutMs: 60_000 });
check('wait: the time limit names what still waits', w.state === 'timeout' && w.jobs.length === 1 && w.jobs[0].state === 'queued', w);
const queuedMac = { ...MAC, status: 'queued', conclusion: '' };
const redWin = { ...WIN, conclusion: 'failure' };
w = wait([{ runs: [going], jobs: [redWin, queuedMac] }]);
check('wait: Windows red while a Mac waits: said at once, not after an hour', w.state === 'stuck' && w.looks === 1 && w.jobs.length === 2 && !w.red, w);
w = wait([{ runs: [going], jobs: [redWin, { ...MAC, status: 'in_progress', conclusion: '' }] }, { runs: [red] }]);
check('wait: a red run in which a job still works ends by itself soon', w.state === 'failed' && w.looks === 2, w);
w = wait([{ runs: [{ ...red, databaseId: 9, event: 'workflow_dispatch' }, going], jobs: [WIN, queuedMac] }], { timeoutMs: 60_000 });
check('wait: a newer run that ended red is named beside the one that waits', w.state === 'timeout' && w.run.databaseId === going.databaseId && w.red?.run.databaseId === 9, w);
w = wait([{ runs: [{ ...RUN, headBranch: 'main', event: 'workflow_dispatch' }] }]);
check('wait: a dry run on a branch is no run of the tag; without one it ends after 5 minutes, not 60', w.state === 'norun' && w.looks <= 17, w);
const long = Array.from({ length: 16 }, () => ({ runs: [going] })); // more than the 5 minutes that a run has to start
check('wait: the same after a run of more than 5 minutes: it did start', wait([...long, { runs: [RUN] }, { runs: [RUN], release: isOut() }]).state === 'published');
check('wait: ... and one that published nothing is still found', wait([...long, { runs: [RUN] }]).state === 'failed');
check('wait: no draft and no release', wait([{ release: null }]).state === 'nodraft');
check('wait: a new draft that GitHub shows only a moment later is no missing one', wait([{ release: null }, { release: null }, { runs: [going] }, { runs: [RUN], release: isOut() }]).state === 'published');
check('wait: public without files (an older release.mjs)', wait([{ release: isOut([]) }]).state === 'bare');
check('wait: GitHub away for a few looks is no answer', wait([{ down: true }, { down: true }, { down: true }, { runs: [RUN], release: isOut() }]).state === 'published');
w = wait([{ down: true }]);
check('wait: GitHub away for longer is an error, with its words', w.state === 'error' && w.error === 'HTTP 502: down' && w.looks === 5, w);

const stand = (result) => releaseStandLines({ result: { url: draft.url, jobs: [], ...result }, repo: 'o/r', version: '1.2.3', commit: SHA, resume: 'node release.mjs 1.2.3 --finish' }).join('\n');
let t = stand({ state: 'failed', run: red, jobs: [{ name: MAC.name, state: 'failure' }] });
check('what stands: tag, draft, the red job, repeat, without the Mac, and the way on',
  /NOT published/.test(t) && t.includes('the tag v1.2.3 on aaaaaaa') && t.includes(draft.url) && t.includes('mac (darwin-arm64): failure') &&
  t.includes('gh run rerun 7 --failed --repo o/r') && t.includes('gh workflow run release-artifacts.yml --repo o/r --ref v1.2.3 -f "what=publish without Mac"') &&
  !t.includes('release delete') && t.trimEnd().endsWith('node release.mjs 1.2.3 --finish'), t);
t = stand({ state: 'failed', run: red, jobs: [{ name: WIN.name, state: 'failure' }, { name: MAC.name, state: 'failure' }] });
check('what stands: with Windows red there is no way without the Mac, but the next patch', !t.includes('without Mac') && t.includes('gh release delete v1.2.3') && t.includes('next patch'), t);
t = stand({ state: 'failed', run: red, jobs: [{ name: 'publish', state: 'failure' }] });
check('what stands: only the last job is red: repeat it, and never drop the version', t.includes('only the last step stopped') && t.includes('gh run rerun 7 --failed') && !t.includes('release delete') && !t.includes('without Mac'), t);
check('what stands: a run whose files are gone is built again, with all systems', t.includes('older than 7 days') && t.includes('--ref v1.2.3 -f "what=publish"'), t);
t = stand({ state: 'timeout', run: going, jobs: [{ name: 'build (win32-x64)', state: 'queued' }] });
check('what stands: a run that still goes needs only time', t.includes('wait: the run publishes the release by itself') && !t.includes('without Mac') && !t.includes('rerun'), t);
t = stand({ state: 'timeout', run: going, jobs: [{ name: MAC.name, state: 'queued' }] });
check('what stands: a Mac that waits can be left out, nothing is called red', t.includes('still goes: mac (darwin-arm64): queued') && t.includes('publish without Mac') && !t.includes('rerun') && !/red/.test(t), t);
t = stand({ state: 'stuck', run: going, jobs: [{ name: WIN.name, state: 'failure' }, { name: MAC.name, state: 'queued' }] });
check('what stands: a run that can not publish any more is ended first, then repeated', t.includes("can't publish any more") && t.indexOf('gh run cancel 7 --repo o/r') > 0 && t.indexOf('gh run cancel 7') < t.indexOf('gh run rerun 7 --failed') && t.includes('next patch') && !t.includes('by itself') && !t.includes('without Mac'), t);
t = stand({ state: 'stuck', run: going, jobs: [{ name: MAC.name, state: 'failure' }, { name: 'mac (darwin-x64)', state: 'queued' }] });
check('what stands: with only Macs left, without them is a way too, and the version stays', t.includes('gh run cancel 7') && t.includes('what=publish without Mac') && !t.includes('release delete'), t);
t = stand({ state: 'timeout', run: going, jobs: [{ name: MAC.name, state: 'queued' }], red: { run: { ...red, databaseId: 9, url: 'https://x/runs/9' }, jobs: [{ name: WIN.name, state: 'failure' }] } });
check('what stands: the newer red run is named and repeated, not started once more', t.includes('https://x/runs/9 ended red: ' + WIN.name + ': failure') && t.includes('gh run rerun 9 --failed') && t.includes('or wait') && !t.includes('without Mac'), t);
t = stand({ state: 'bare' });
check('what stands: public without files is said first, with the way back to a draft', /^v1\.2\.3 is PUBLIC, but without its files/.test(t) && t.includes('gh release edit v1.2.3 --repo o/r --draft=true') && t.includes('what=publish"'), t);
t = stand({ state: 'norun' });
check('what stands: no run is started by hand', t.includes('no run of release-artifacts.yml') && t.includes('what=publish"'), t);

// ---------- which runs publish without files for Macs
// Job lists as GitHub gives them: a matrix job that is left out, or was never settled, keeps its expression in its name.
const job = (name, conclusion = 'success', status = 'completed') => ({ name, status, conclusion: status === 'completed' ? conclusion : '' });
const TAG_JOB = job('tag');
const BUILDS = [job('build (win32-x64)'), job('build (linux-x64)')];
const LEFT_OUT = job('mac (${{ matrix.platform }})', 'skipped');
const MACS = (conclusion, status) => [job('mac (darwin-arm64)', conclusion, status), job('mac (darwin-x64)', conclusion, status)];
const REST = (conclusion) => [job('sums', conclusion), job('publish', conclusion)];
const HAND = { event: 'workflow_dispatch' };
const BARE_JOBS = [TAG_JOB, ...BUILDS, LEFT_OUT, ...REST('cancelled')];
const UNSETTLED = [job('tag', 'cancelled'), job('build (${{ matrix.platform }})', 'cancelled'), job('mac (${{ matrix.platform }})', 'skipped'), ...REST('cancelled')];
const macsFor = (jobs, more = {}) => wait([{ runs: [{ ...red, ...more }], jobs }]).run.macs;
check('kind: a tag push has the Macs, whatever its jobs say', macsFor(UNSETTLED) === 'with');
check('kind: by hand with the Macs', macsFor([TAG_JOB, ...BUILDS, ...MACS('cancelled')], HAND) === 'with');
check('kind: by hand without the Mac, cancelled or not', macsFor(BARE_JOBS, HAND) === 'without');
check('kind: stopped before its jobs were settled: not known', macsFor(UNSETTLED, HAND) === 'unknown');
check('kind: mac skipped though the tag job failed: not known', macsFor([job('tag', 'failure'), job('build (${{ matrix.platform }})', 'skipped'), LEFT_OUT], HAND) === 'unknown');
check('kind: tag not passed, or no build settled: each alone is not known', macsFor([job('tag', 'failure'), ...BUILDS, LEFT_OUT], HAND) === 'unknown' && macsFor([TAG_JOB, LEFT_OUT], HAND) === 'unknown');
check('kind: no job list: not known', macsFor([], HAND) === 'unknown');

const PERMANENT = /no files for Macs, and that can't be undone/;
const lineWith = (text, part) => text.split('\n').find((l) => l.includes(part)) ?? '';
const older = { ...going, databaseId: 7 };
const newer = (more) => ({ ...RUN, databaseId: 9, event: 'workflow_dispatch', url: 'https://ci.example/9', ...more });
const waitingJobs = [TAG_JOB, ...BUILDS, ...MACS('', 'queued')];
/** wait() with jobs of its own for each run. */
const scene = (runs, byId, timeoutMs = 60_000) => {
  let clock = 0;
  const said = [];
  const ok = (v) => ({ status: 0, stdout: JSON.stringify(v), stderr: '' });
  const run = (args) => (args[1] === 'list' ? ok(runs) : args[0] === 'run' ? ok({ jobs: byId[args[2]] ?? [] }) : ok(draft));
  const r = waitForRelease({ repo: 'o/r', version: '1.2.3', run, timeoutMs, sleep: (ms) => { clock += ms; }, now: () => clock, log: (l) => said.push(l) });
  return { r, text: stand(r), said: said.join('\n') };
};

let x = scene([newer({ conclusion: 'cancelled' }), older], { 7: waitingJobs, 9: BARE_JOBS });
check('a cancelled newer run without the Mac is not offered while the first waits', x.r.state === 'timeout' && !x.text.includes('rerun 9') && x.text.includes('was cancelled, so it is not offered again') && x.text.includes('wait: the run that still goes'), x.text);
check('... and starting without the Mac says that it is for good', PERMANENT.test(lineWith(x.text, 'what=publish without Mac')), x.text);

x = scene([newer({ conclusion: 'failure' }), older], { 7: waitingJobs, 9: [TAG_JOB, job('build (win32-x64)', 'failure'), job('build (linux-x64)'), LEFT_OUT, ...REST('skipped')] });
check('a red newer run without the Mac: the repeat line says what it publishes', PERMANENT.test(lineWith(x.text, 'rerun 9')) && x.text.includes('what=publish"'), x.text);

x = scene([newer({ conclusion: 'failure' }), older], { 7: waitingJobs, 9: UNSETTLED });
check('a red newer run of a kind that can not be told: the line says so', /does not tell/.test(lineWith(x.text, 'rerun 9')) && /can't be undone/.test(lineWith(x.text, 'rerun 9')), x.text);

x = scene([newer({ conclusion: 'cancelled' })], { 9: BARE_JOBS });
check('only a cancelled run without the Mac is left: its repeat line says what it publishes', x.r.state === 'failed' && PERMANENT.test(lineWith(x.text, 'rerun 9')) && x.text.includes('what=publish"'), x.text);

x = scene([newer({ status: 'in_progress', conclusion: '' })], { 9: [TAG_JOB, job('build (win32-x64)', '', 'in_progress'), job('build (linux-x64)'), LEFT_OUT] });
check('a run without the Mac that still goes: "wait" says what comes out, and how to stop it', x.r.state === 'timeout' && PERMANENT.test(lineWith(x.text, 'by itself')) && x.text.includes('gh run cancel 9'), x.text);

x = scene([newer({ status: 'queued', conclusion: '' }), older], { 7: waitingJobs, 9: [job('tag', '', 'queued')] });
check('a run by hand that has only just started: not known, and said', /does not tell/.test(lineWith(x.text, 'by itself')), x.text);

x = scene([newer({ status: 'in_progress', conclusion: '' }), older], { 7: waitingJobs, 9: [TAG_JOB, job('build (win32-x64)', 'failure'), job('build (linux-x64)', '', 'in_progress'), LEFT_OUT] });
check('a stuck run without the Mac: the repeat after the cancel says what it publishes', x.r.state === 'stuck' && PERMANENT.test(lineWith(x.text, 'rerun 9')), x.text);

x = scene([newer({ status: 'completed', conclusion: 'cancelled' }), { ...older, databaseId: 8, event: 'workflow_dispatch', url: 'https://ci.example/8' }, older], { 7: waitingJobs, 8: [TAG_JOB, ...BUILDS, LEFT_OUT], 9: BARE_JOBS });
check('the run that "wait" means has no Macs: said', PERMANENT.test(lineWith(x.text, 'by itself')), x.text);

x = scene([newer({ status: 'queued', conclusion: '' }), { ...older, databaseId: 8, event: 'workflow_dispatch', url: 'https://ci.example/8' }], { 8: [TAG_JOB, ...BUILDS, LEFT_OUT], 9: waitingJobs });
check('another run without the Mac that still goes is named', PERMANENT.test(lineWith(x.text, 'ci.example/8')) && x.text.includes('gh run cancel 8'), x.text);

// While it still waits, before any time limit.
const bareGoing = [TAG_JOB, job('build (win32-x64)', '', 'in_progress'), job('build (linux-x64)'), LEFT_OUT];
x = scene([newer({ status: 'in_progress', conclusion: '' })], { 9: bareGoing });
check('the wait itself says that the run has no Macs', /ci\.example\/9 was started without the Mac: .*can't be undone/.test(x.said), x.said);
x = scene([newer({ status: 'queued', conclusion: '' }), { ...older, databaseId: 8, event: 'workflow_dispatch', url: 'https://ci.example/8' }], { 8: bareGoing, 9: waitingJobs });
check('... and so for another run beside it', x.said.includes('ci.example/8 was started without the Mac') && !x.said.includes('ci.example/9 was'), x.said);
x = scene([older], { 7: waitingJobs });
check('... and nothing for a run with the Macs', !x.said.includes('CAREFUL'), x.said);
x = scene([newer({ conclusion: 'failure' }), { ...older, databaseId: 8, event: 'workflow_dispatch', url: 'https://ci.example/8' }], { 8: bareGoing, 9: BARE_JOBS });
check('two runs without the Mac: the one that goes is ended before a new one is started, said once', x.text.split('for certain').length === 2 && x.text.indexOf('gh run cancel 8') < x.text.indexOf('for certain'), x.text);

// Every job left is red: the run is closing.
const closing = [TAG_JOB, job('build (win32-x64)', 'failure'), job('build (linux-x64)'), ...MACS(), job('sums', 'skipped'), job('publish', 'skipped')];
w = wait([{ runs: [going], jobs: closing }, { runs: [red], jobs: closing }]);
check('a run that is just ending is looked at again, not called stuck', w.state === 'failed' && w.looks === 2, w);
x = scene([going], { 7: closing });
check('... and at the time limit it is said to be ending, with nothing to cancel or repeat', x.r.state === 'ending' && x.text.includes('is ending') && !/run (cancel|rerun)|workflow run|release delete/.test(x.text), x.text);

x = scene([going], { 7: [TAG_JOB, ...BUILDS, ...MACS('failure'), job('sums', 'skipped'), job('publish', 'skipped')] });
check('... also when only the Macs are red: no start without them yet', x.r.state === 'ending' && !x.text.includes('workflow run'), x.text);

// A run without the Macs publishes before one that waits for them: it is ended first.
const before = (text, a, b) => text.includes(a) && text.includes(b) && text.indexOf(a) < text.indexOf(b);
const bare8 = { ...older, databaseId: 8, event: 'workflow_dispatch', url: 'https://ci.example/8' };
x = scene([newer({ status: 'in_progress', conclusion: '' }), older], { 7: waitingJobs, 9: bareGoing });
check('without the Mac and still going: it is ended before a new run is started', before(x.text, 'FIRST', 'gh run cancel 9') && before(x.text, 'gh run cancel 9', 'what=publish"') && x.text.includes('start a new run when those have ended'), x.text);
check('... and the wait says how to stop it', x.said.includes('cancel that run there'), x.said);
x = scene([newer({ status: 'queued', conclusion: '' }), bare8], { 8: bareGoing, 9: waitingJobs });
check('waiting for the run with Macs: the one without is ended first', before(x.text, 'gh run cancel 8 --repo o/r\n', 'by itself') && /CAREFUL/.test(lineWith(x.text, 'by itself')), x.text);
x = scene([newer({ conclusion: 'failure' }), bare8], { 8: bareGoing, 9: [TAG_JOB, ...BUILDS, ...MACS('failure')] });
check('repeating the run with Macs: the one without is ended first', before(x.text, 'gh run cancel 8 --repo o/r\n', 'rerun 9') && /CAREFUL/.test(lineWith(x.text, 'rerun 9')), x.text);
// What a reader does who takes the first thing that stands there.
x = scene([newer({ status: 'in_progress', conclusion: '' })], { 9: bareGoing });
check('after its end nobody is told to wait for it: the new run comes first', before(x.text, 'what=publish"', 'by itself') && x.text.includes('end nothing and wait'), x.text);
x = scene([newer({ conclusion: 'failure' }), older], { 7: waitingJobs, 9: BARE_JOBS });
check('a red run without the Mac beside one with them: wait first, the repeat last', before(x.text, 'by itself', 'rerun 9') && before(x.text, 'what=publish"', 'rerun 9'), x.text);
x = scene([newer({ conclusion: 'cancelled' })], { 9: BARE_JOBS });
check('only a run without the Mac: the new run first, the repeat last', before(x.text, 'what=publish"', 'rerun 9'), x.text);
x = scene([newer({ status: 'in_progress', conclusion: '' })], { 9: [TAG_JOB, job('build (win32-x64)', 'failure'), job('build (linux-x64)', '', 'queued'), LEFT_OUT] });
check('a stuck run without the Mac: end it, the new run, the repeat last', before(x.text, 'gh run cancel 9', 'when that one has ended') && before(x.text, 'what=publish"', 'release delete') && before(x.text, 'what=publish"', 'rerun 9'), x.text);
x = scene([newer({ status: 'queued', conclusion: '' }), bare8], { 8: bareGoing, 9: waitingJobs });
check('the command that ends a run stands there once, and no second run without the Mac is offered', x.text.split('gh run cancel 8').length === 2 && !x.text.includes('what=publish without Mac'), x.text);
// Only Macs are waited for, but another run that goes may publish without them: why the way without the Mac is not there, and when to ask.
const NOT_NOW = /without the Mac: not offered now, as a run named above still goes and may publish without the files for Macs\. When it has ended, run this again/;
x = scene([newer({ status: 'queued', conclusion: '' }), bare8], { 8: bareGoing, 9: waitingJobs });
check('not offered: it says why and when to ask again, before the command for that', before(x.text, 'not offered now', 'Then run this again') && NOT_NOW.test(x.text), x.text);
x = scene([newer({ status: 'queued', conclusion: '' }), bare8], { 8: [job('tag', '', 'queued')], 9: waitingJobs });
check('... also when GitHub does not tell how that run was started', x.r.state === 'timeout' && NOT_NOW.test(x.text), x.text);
x = scene([newer({ status: 'queued', conclusion: '' }), { ...bare8, status: 'completed', conclusion: 'cancelled' }], { 8: BARE_JOBS, 9: waitingJobs });
check('... and once it has ended, the way without the Mac is there again', x.text.includes('what=publish without Mac') && !x.text.includes('not offered now'), x.text);
x = scene([newer({ status: 'queued', conclusion: '' }), bare8], { 8: bareGoing, 9: [TAG_JOB, job('build (win32-x64)', '', 'queued'), ...MACS('', 'queued')] });
check('... and nothing of this while more than the Macs is waited for', !x.text.includes('not offered now') && !x.text.includes('what=publish without Mac'), x.text);

x = scene([older], { 7: waitingJobs });
check('only runs with Macs: nothing to end first', !x.text.includes('FIRST') && !x.text.includes('CAREFUL'), x.text);

t = stand({ state: 'failed', run: red, jobs: [{ name: 'publish', state: 'failure' }] });
check('what stands: the 7 days are an "if"', t.includes('- if the run is older than 7 days, its files are gone') && !PERMANENT.test(t), t);

fs.rmSync(tmp, { recursive: true, force: true });
if (bad.notesFile) fs.rmSync(path.dirname(bad.notesFile), { recursive: true, force: true });
if (viewBad.notesFile) fs.rmSync(path.dirname(viewBad.notesFile), { recursive: true, force: true });
console.log(`${passed}/${passed + failed} gh-release checks passed`);
process.exit(failed ? 1 : 0);
