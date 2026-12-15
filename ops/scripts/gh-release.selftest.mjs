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
import { ghReleaseArgs, publishGithubRelease, releaseGhAccount, releaseGhEnv, rerunCommand } from './lib/gh-release.mjs';

let passed = 0;
let failed = 0;
const check = (name, cond, detail = '') => {
  if (cond) passed++;
  else {
    failed++;
    console.log(`FAIL ${name}${detail ? `\n     ${JSON.stringify(detail)}` : ''}`);
  }
};

const TOKEN = 'fake-token-gr-0000';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gh-release-selftest-'));
const stub = path.join(tmp, 'gh-stub.mjs');
const log = path.join(tmp, 'calls.jsonl');
// The stub: records argv, whether GH_TOKEN was set, and the notes file's text.
// STUB_RELEASE: "exists" (view succeeds) or "missing" (view says not found);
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
  "  if (process.env.STUB_RELEASE === 'exists') { process.stdout.write('{\"tagName\":\"v1.2.3\"}\\n'); process.exit(0); }",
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
const created = publishGithubRelease(opts({ ...baseEnv(), STUB_RELEASE: 'missing', GH_TOKEN: TOKEN }, { user: 'me-personal' }));
const c = calls();
const create = c.find((x) => x.args[1] === 'create');
check('a missing release is created', created.ok && created.action === 'create' && c[0].args[1] === 'view' && !!create, c.map((x) => x.args.slice(0, 2).join(' ')));
check('create gets the tag, repo, --verify-tag, title, notes file and --latest',
  create && create.args.slice(0, 5).join(' ') === 'release create v1.2.3 --repo dodd-zone/dodd' && create.args.includes('--verify-tag') && create.args.includes('--latest') &&
  create.args[create.args.indexOf('--title') + 1] === 'Dodd 1.2.3', create?.args);
check('the notes are the text passed in, unchanged', create?.notes === NOTES, create?.notes);
check('the account token reaches every gh call', c.every((x) => x.token === TOKEN));
check('the notes file is removed after a success', created.notesFile === null && !fs.existsSync(create.args[create.args.indexOf('--notes-file') + 1]));

reset();
const edited = publishGithubRelease(opts({ ...baseEnv(), STUB_RELEASE: 'exists' }));
const e2 = calls();
check('an existing release is edited, not created again', edited.ok && edited.action === 'edit' && e2.some((x) => x.args[1] === 'edit') && !e2.some((x) => x.args[1] === 'create'), e2.map((x) => x.args[1]));
check('edit keeps the title, notes and Latest', e2.find((x) => x.args[1] === 'edit')?.notes === NOTES && e2.find((x) => x.args[1] === 'edit').args.includes('--latest'));

reset();
const plan = publishGithubRelease(opts(baseEnv(), { dryRun: true, user: 'me-personal' }));
check('dry run: no gh call at all', calls().length === 0);
check('dry run: the plan is the create command, as the account', plan.action === 'plan' && plan.command.startsWith('GH_TOKEN=$(gh auth token --user me-personal) gh release create v1.2.3 --repo dodd-zone/dodd --verify-tag'), plan.command);

reset();
const bad = publishGithubRelease(opts({ ...baseEnv(), STUB_RELEASE: 'missing', STUB_FAIL: 'create', GH_TOKEN: TOKEN }, { user: 'me-personal' }));
check('a failed create is reported, not thrown', !bad.ok && bad.action === 'create' && /stub failure on create/.test(bad.error), bad);
check('the failure keeps the notes file for the rerun', bad.notesFile && fs.readFileSync(bad.notesFile, 'utf8') === NOTES);
check('the rerun command names the account lookup, never the token', bad.command.includes('GH_TOKEN=$(gh auth token --user me-personal) gh release create v1.2.3') && bad.command.includes(bad.notesFile.includes(' ') ? `"${bad.notesFile}"` : bad.notesFile) && !bad.command.includes(TOKEN), bad.command);

reset();
const viewBad = publishGithubRelease(opts({ ...baseEnv(), STUB_FAIL: 'view' }));
check('a view that fails for another reason (auth, network) does not try to create', !viewBad.ok && viewBad.action === 'view' && !calls().some((x) => x.args[1] === 'create'), viewBad);

check('rerunCommand quotes arguments with spaces', rerunCommand(ghReleaseArgs({ action: 'create', repo: 'o/r', version: '1.0.0', title: 'Dodd 1.0.0', notesFile: 'n.md' })) === 'gh release create v1.0.0 --repo o/r --verify-tag --title "Dodd 1.0.0" --notes-file n.md --latest');

fs.rmSync(tmp, { recursive: true, force: true });
if (bad.notesFile) fs.rmSync(path.dirname(bad.notesFile), { recursive: true, force: true });
if (viewBad.notesFile) fs.rmSync(path.dirname(viewBad.notesFile), { recursive: true, force: true });
console.log(`${passed}/${passed + failed} gh-release checks passed`);
process.exit(failed ? 1 : 0);
