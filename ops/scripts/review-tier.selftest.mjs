#!/usr/bin/env node
// Self-test for ops/scripts/review-tier.mjs: every T1 rule, every T3 class, the rule that
// code is never T3 (on hand-written paths and on every tracked file of this checkout),
// renames, symlinks and submodules, the CSS proof, the floor, the git source (temp repos)
// and the gh source (a fake gh), and the fail-closed exit 2 on every read error. No network.
//
//   node ops/scripts/review-tier.selftest.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { classifyDiff, classifyEntry, classifyPath, T1_TOKENS, WEAK_TOKENS } from './review-tier.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const SCRIPT = path.join(HERE, 'review-tier.mjs');

let passed = 0;
let failed = 0;
const check = (name, cond, detail = '') => {
  if (cond) passed++;
  else {
    failed++;
    console.log(`FAIL ${name}${detail ? `\n     ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''}`);
  }
};
const tierOf = (p, extra = {}) => classifyPath(p, { path: p, ...extra }).tier;
const diff = (...files) => classifyDiff(files.map((f) => (typeof f === 'string' ? { status: 'modified', path: f } : f))).tier;

// --- T1: each rule, with the path it was derived from
for (const p of [
  '.github/workflows/ci.yml', '.github/actions/setup/action.yml', '.github/dependabot.yml', '.github/CODEOWNERS',
  'package.json', 'apps/control-plane/package.json', 'packages/tasks/package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', '.npmrc', 'turbo.json',
  'migrations/0007-x.mjs', 'migrations/README.md', 'migrations/0007-x.selftest.mjs', // migrations/ loads what it holds: even a test-named file
  '.claude-plugin/marketplace.json', 'plugins/dodd/.claude-plugin/plugin.json', 'plugins/dodd/hooks/hooks.json',
  'plugins/dodd/hooks/git-guard.mjs', 'plugins/dodd/hooks/lessons-hook.mjs', 'plugins/dodd/run-hook.mjs',
  '.leak-scan-allow.json', '.env', '.env.local', '.claude/settings.json', '.codex/config.toml',
  'services/jobs/src/scheduler.ts', 'services/mcp/src/server.ts',
  'packages/activation/src/approve.mjs', 'packages/activation/src/store.mjs',
  'ops/scripts/upgrade.mjs', 'ops/scripts/update.mjs', 'ops/scripts/lib/upgrade-txn.mjs', 'ops/scripts/release.mjs', 'ops/scripts/publish-release.mjs',
  'ops/scripts/train.mjs', 'ops/scripts/state-backup.mjs', 'ops/scripts/leak-scan.mjs', 'ops/scripts/lib/leak-rules.mjs', 'ops/scripts/activation.mjs',
  'ops/scripts/lib/service-supervisor.mjs', 'ops/scripts/stop-running.mjs', 'ops/scripts/lib/launch-port.mjs', 'ops/scripts/migrate.mjs', 'ops/scripts/lib/migrations.mjs',
  'ops/scripts/claude-sync.mjs', 'ops/scripts/move-content.mjs', 'ops/scripts/setup.mjs', 'ops/scripts/lib/release-flow.mjs',
  'packages/core-lib/src/state-backup.mjs', 'packages/core-lib/src/locks.mjs', 'packages/core-lib/src/fs-atomic.ts', 'packages/core-lib/src/redact-local.mjs',
  'packages/core-lib/src/scheduler-lease.mjs', 'packages/core-lib/src/outward-action.mjs', 'packages/tasks/src/write-lock.ts', 'packages/tasks/src/private-store.ts',
  'packages/tasks/src/installed-grants.ts', 'packages/core-lib/src/pack-gate.mjs', 'packages/core-lib/src/windows-process-tree.ts',
  'apps/control-plane/middleware.ts', 'apps/control-plane/lib/csp.ts', 'apps/control-plane/lib/dashboard-request.ts', 'apps/control-plane/lib/project-access.ts',
  'apps/control-plane/start.bat', 'apps/control-plane/open.sh', 'apps/control-plane/stop-running.ps1',
  'apps/control-plane/app/api/install/update/route.ts', 'apps/control-plane/app/api/activation/route.ts', 'apps/control-plane/app/api/projects/[key]/app/grants/route.ts',
  'apps/control-plane/app/review/activation/page.tsx', 'apps/control-plane/lib/data/activation.ts', 'apps/control-plane/lib/data/install.ts',
]) {
  check(`T1: ${p}`, tierOf(p) === 'T1', classifyPath(p));
}
// every concern in the token table fires on its own
for (const [concern, words] of Object.entries(T1_TOKENS)) {
  for (const w of words) check(`T1 token ${concern}/${w}`, tierOf(`packages/x/src/${w}-thing.mjs`) === 'T1', classifyPath(`packages/x/src/${w}-thing.mjs`));
}
for (const w of WEAK_TOKENS) check(`T1 weak token ${w} in a library`, tierOf(`packages/x/src/${w}-thing.mjs`) === 'T1');
for (const p of ['apps/control-plane/lib/inbox-notes.ts', 'apps/control-plane/lib/attention-actions.ts', 'apps/control-plane/lib/decision-claims.ts', 'packages/tasks/src/schema.ts', 'packages/lessons/src/names.mjs', 'packages/roadmaps/src/store.ts', 'packages/core-lib/src/actions.ts', 'apps/control-plane/app/api/health/route.ts', 'apps/control-plane/app/api/tasks/[id]/route.ts']) check(`T1 data or API layer: ${p}`, tierOf(p) === 'T1', classifyPath(p));
// ... but the dashboard's own views are not writes: an Inbox page is a page
for (const p of ['apps/control-plane/components/inbox/InboxView.tsx', 'apps/control-plane/components/tasks/TaskActions.tsx', 'apps/control-plane/app/inbox/page.tsx', 'apps/control-plane/app/decisions/loading.tsx']) check(`T2 dashboard view: ${p}`, tierOf(p) === 'T2', classifyPath(p));
check('a strong token still counts in a dashboard page', tierOf('apps/control-plane/app/review/activation/page.tsx') === 'T1');
// whole words only: a page of "updates" or a "tokens" stylesheet is not the upgrade path or a secret
check('T1 token is a whole word (updates)', tierOf('apps/control-plane/app/review/updates/page.tsx') === 'T2', classifyPath('apps/control-plane/app/review/updates/page.tsx'));
check('T1 token is a whole word (processed)', tierOf('apps/control-plane/lib/processed.ts') === 'T2');

// --- T3: the four classes, and nothing else
for (const [p, cls] of [
  ['docs/shipping.md', 'docs'], ['docs/assets/dashboard.png', 'docs'], ['docs/assets/a.jpg', 'docs'], ['README.md', 'docs'],
  ['CHANGELOG.md', 'changelog'], ['changelog/unreleased/2026-12-18-x.md', 'changelog'], ['changelog/0.61.0.md', 'changelog'], ['changelog/_template.md', 'changelog'],
  ['ops/scripts/x.selftest.mjs', 'test'], ['apps/control-plane/scripts/x.selftest.ts', 'test'], ['plugins/dodd/hooks/git-guard.selftest.mjs', 'test'],
  ['apps/control-plane/e2e/specs/01-shell-nav.spec.mjs', 'test'], ['apps/control-plane/e2e/run.mjs', 'test'], ['apps/control-plane/e2e/known-bugs.json', 'test'],
  ['packages/core-lib/src/fixtures/pack-host-fixture.mjs', 'test'], ['ops/scripts/fixtures/a/b.json', 'test'], ['plugins/dodd/hooks/band.test.tsx', 'test'],
  ['ops/project-isolation.acceptance.mjs', 'test'], ['packages/content-index/src/selftest.ts', 'test'], ['services/jobs/src/selftest.ts', 'test'], ['modules/health-widget/selftest.mjs', 'test'],
]) {
  const r = classifyPath(p);
  check(`T3 ${cls}: ${p}`, r.tier === 'T3' && r.class === cls, r);
}
{
  const r = classifyPath('apps/control-plane/app/styles/shell.css', { status: 'modified', patch: '@@ -1 +1 @@\n-a{color:red}\n+a{color:blue}' });
  check('T3 css: clean patch', r.tier === 'T3' && r.class === 'css', r);
}

// --- never T3 for anything else
for (const p of [
  'docs/tool.mjs', 'docs/x.json', 'docs/x.yml', 'docs/x.svg', 'docs/x.html', 'docs/x.sh', 'docs/x.ts', 'docs/x', 'docs/x.png.exe', 'docs/x.MD.bak', // docs/ holds code too
  'changelog/x.json', 'changelog/x.mjs', 'CHANGELOG.txt', 'README.markdown', 'readme.md', 'Readme.md', 'DOCS/x.md', 'Docs/x.md', // case counts: git paths are case-sensitive
  'apps/control-plane/README.md', 'packages/view-kit/README.md', 'ops/trials/sqlite/README.md', 'apps/README.md', 'LICENSE', '.gitignore', '.env.example', // another .md may be read by a test
  'ops/scripts/new-tool.mjs', 'ops/scripts/lib/x.mjs', 'packages/x/src/index.ts', 'apps/control-plane/components/Button.tsx', 'apps/control-plane/app/page.tsx',
  'apps/control-plane/lib/format/display.ts', 'modules/x/jobs/y/run.mjs', 'modules/x/jobs/y/config.yaml', 'packages/view-kit/kit.js', 'packages/view-kit/kit.css.map',
  'x.selftest', 'x.test', 'x.selftest.mjs.bak', 'fixtures.mjs', 'e2e.mjs', 'notfixtures/x.mjs', 'myfixtures/x.mjs', 'something.selftestx.mjs',
  'selftest-helper.mjs', 'selftests.mjs', 'unknown-file.zzz', 'Dockerfile', 'Makefile',
]) {
  check(`never T3: ${p}`, tierOf(p) !== 'T3', classifyPath(p));
}
check('unknown is T2', tierOf('weird/path/file.zzz') === 'T2');
check('instruction files are T2, not docs', ['CLAUDE.md', 'AGENTS.md', 'CLAUDE.core.md', 'Codex.core.md', 'plugins/dodd/skills/add-folder/SKILL.md', 'plugins/dodd/agents/admin.md', 'templates/workspace/.claude/rules/x.md', 'modules/x/jobs/y/prompt.md', '.claude/skills/x/SKILL.md', 'docs/CLAUDE.md', '.github/pull_request_template.md'].every((p) => tierOf(p) === 'T2'),
  ['CLAUDE.md', 'AGENTS.md', 'docs/CLAUDE.md', 'plugins/dodd/agents/admin.md'].map((p) => classifyPath(p)));
check('a path with spaces and unicode is classified', tierOf('docs/ünï code.md') === 'T3');
for (const bad of ['', '/abs/x.md', 'C:/x.md', '../x.md', 'a/../b.md', 'a//b.md']) {
  let threw = false;
  try {
    classifyPath(bad);
  } catch {
    threw = true;
  }
  check(`unusable path rejected: ${JSON.stringify(bad)}`, threw);
}
check('Windows separators are normalised', tierOf('docs\\shipping.md') === 'T3' && tierOf('migrations\\0001-x.mjs') === 'T1');

// --- CSS is T3 only when shown to be visual
const cssTier = (patch, status = 'modified') => classifyEntry({ path: 'apps/control-plane/app/styles/x.css', status, patch }).tier;
check('css clean patch is T3', cssTier('+.a { color: red; margin: 0 }') === 'T3');
check('css with a relative url is T3', cssTier('+.a { background: url(./x.png) }') === 'T3');
check('css with an inline image is T3', cssTier('+.a { background: url(data:image/png;base64,AAAA) }') === 'T3');
check('css deletion without a patch is T3', cssTier(undefined, 'removed') === 'T3');
check('css @import is T2', cssTier('+@import "other.css";') === 'T2');
check('css external url is T2', cssTier('+.a { background: url(https://x.example/a.png) }') === 'T2');
check('css protocol-relative url is T2', cssTier('+.a { background: url(//x.example/a.png) }') === 'T2');
check('css html data url is T2', cssTier('+.a { background: url("data:text/html,x") }') === 'T2');
check('css expression() is T2', cssTier('+.a { width: expression(alert(1)) }') === 'T2');
check('css javascript: is T2', cssTier('+.a { background: url(javascript:alert(1)) }') === 'T2');
check('css without a patch is T2 (not shown to be visual)', cssTier(null) === 'T2' && cssTier(undefined) === 'T2');
check('css bad line only in removed text is T3', cssTier('-@import "old.css";\n+.a { color: red }') === 'T3');

// --- an SVG is T3 only under docs/ and only when shown to be a plain picture
const svgTier = (patch, status = 'modified', p = 'docs/assets/a.svg') => classifyEntry({ path: p, status, patch }).tier;
check('svg plain patch under docs is T3', svgTier('+<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><path d="M0 0" font-size="3" fill="url(#g)"/></svg>') === 'T3');
check('svg removed without a patch is T3', svgTier(undefined, 'removed') === 'T3');
check('svg script is T2', svgTier('+<svg><script>x</script></svg>') === 'T2');
check('svg event handler is T2', svgTier('+<svg onload="x()"></svg>') === 'T2');
check('svg external href is T2', svgTier('+<svg><a href="https://x.example"/></svg>') === 'T2');
check('svg foreignObject is T2', svgTier('+<svg><foreignObject/></svg>') === 'T2');
check('svg embedded image is T2', svgTier('+<svg><image href="data:image/png;base64,AA"/></svg>') === 'T2');
check('svg without a patch is T2', svgTier(null) === 'T2');
check('svg outside docs is T2', svgTier('+<svg/>', 'modified', 'apps/control-plane/public/a.svg') === 'T2');

// --- a diff is the highest of its files
check('docs only is T3', diff('docs/a.md', 'changelog/unreleased/2026-12-18-x.md', 'ops/scripts/a.selftest.mjs') === 'T3');
check('docs + code is T2', diff('docs/a.md', 'ops/scripts/new-tool.mjs') === 'T2');
check('docs + hook is T1', diff('docs/a.md', 'plugins/dodd/hooks/git-guard.mjs') === 'T1');
check('tests + manifest is T1', diff('ops/scripts/a.selftest.mjs', 'package.json') === 'T1');
check('tests + lockfile is T1', diff('ops/scripts/a.selftest.mjs', 'pnpm-lock.yaml') === 'T1');
check('code + critical is T1', diff('ops/scripts/new-tool.mjs', '.github/workflows/ci.yml') === 'T1');
check('one unknown file lifts a docs diff to T2', diff('docs/a.md', 'mystery.zzz') === 'T2');
check('an empty diff is T2, not T3', classifyDiff([]).tier === 'T2' && classifyDiff([]).reasons.length === 1);
{
  const r = classifyDiff([{ status: 'modified', path: 'docs/a.md' }, { status: 'modified', path: 'ops/scripts/x.mjs' }]);
  check('reasons name the driving file', r.tier === 'T2' && r.reasons.some((x) => x.startsWith('ops/scripts/x.mjs')), r.reasons);
  check('files carry path, class and tier', r.files.length === 2 && r.files.every((f) => f.path && f.class && f.tier), r.files);
}
check('many driving files are summarised', classifyDiff(Array.from({ length: 20 }, (_, i) => ({ status: 'added', path: `ops/scripts/a${i}.mjs` }))).reasons.length === 9);

// --- renames count as the higher class of both ends; modes are T1
const ren = (oldPath, p) => classifyEntry({ status: 'renamed', oldPath, path: p }).tier;
check('rename docs to docs is T3', ren('docs/a.md', 'docs/b.md') === 'T3');
check('rename test to test is T3', ren('ops/a.selftest.mjs', 'ops/b.selftest.mjs') === 'T3');
check('rename code into docs is not T3', ren('ops/scripts/tool.mjs', 'docs/tool.md') === 'T2');
check('rename hook into docs stays T1', ren('plugins/dodd/hooks/git-guard.mjs', 'docs/git-guard.md') === 'T1');
check('rename docs into code is T2', ren('docs/a.md', 'ops/scripts/a.mjs') === 'T2');
check('rename docs into a hook is T1', ren('docs/a.md', 'plugins/dodd/hooks/a.mjs') === 'T1');
check('rename code to code is T2', ren('ops/scripts/a.mjs', 'ops/scripts/lib/a.mjs') === 'T2');
check('rename code into a T1 path is T1', ren('ops/scripts/a.mjs', 'ops/scripts/upgrade-a.mjs') === 'T1');
check('symlink at a docs path is T1', classifyEntry({ status: 'added', path: 'docs/a.md', mode: '120000' }).tier === 'T1');
check('submodule at a docs path is T1', classifyEntry({ status: 'added', path: 'docs/a.md', mode: '160000' }).tier === 'T1');
check('type change is T1', classifyEntry({ status: 'typechange', path: 'docs/a.md' }).tier === 'T1');
check('a regular docs file is T3', classifyEntry({ status: 'modified', path: 'docs/a.md', mode: '100644' }).tier === 'T3');

// --- the rule against this checkout: nothing but a marked doc, test or CSS file is ever T3
const tracked = spawnSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26 });
const files = tracked.status === 0 ? tracked.stdout.split('\0').filter(Boolean) : [];
check('the checkout lists its files', files.length > 200, files.length);
const CODE_FILE = /\.(?:[cm]?[jt]sx?|sh|bat|ps1|cmd|py|ya?ml|toml|json)$/i;
const TEST_MARK = /\.(?:selftest|test|spec|acceptance)\.[cm]?[jt]sx?$|(?:^|\/)selftest\.[cm]?[jt]sx?$|(?:^|\/)(?:fixtures|__fixtures__|__tests__|e2e)\//;
const t3Files = [];
const strayT3 = [];
const codeNotT2 = [];
const t1Count = { T1: 0, T2: 0, T3: 0 };
for (const f of files) {
  const r = classifyPath(f, { status: 'modified', patch: '+.a{color:red}' });
  t1Count[r.tier]++;
  if (r.tier === 'T3') {
    t3Files.push(f);
    if (!(TEST_MARK.test(f) || /\.css$/.test(f) || /^(?:docs|changelog)\//.test(f) || /^(?:README|CHANGELOG)\.md$/.test(f))) strayT3.push(f);
  }
  if (CODE_FILE.test(f) && !TEST_MARK.test(f) && !/\.css$/.test(f) && r.tier === 'T3') codeNotT2.push(f);
  if (/^docs\//.test(f) && /\.(?:mjs|ts|json|ya?ml|sh|html)$/i.test(f) && r.tier === 'T3') codeNotT2.push(f);
}
check('every T3 file of the checkout is a doc, a test or CSS', strayT3.length === 0, strayT3.slice(0, 5));
check('no non-test code or configuration file of the checkout is T3', codeNotT2.length === 0, codeNotT2.slice(0, 5));
check('the checkout has files in every tier', t1Count.T1 > 50 && t1Count.T2 > 50 && t1Count.T3 > 50, t1Count);
// A non-test source file must not load a fixtures, e2e or self-test module: those are T3, so a
// production import of one would let a "test-only" change alter shipped code.
{
  const stray = [];
  for (const f of files.filter((x) => /\.(?:[cm]?[jt]sx?)$/.test(x) && classifyPath(x).class !== 'test')) {
    let text;
    try {
      text = fs.readFileSync(path.join(ROOT, f), 'utf8');
    } catch {
      continue;
    }
    for (const m of text.matchAll(/(?:from\s+|import\s*\(\s*|require\s*\(\s*)['"]([^'"\n]+)['"]/g)) {
      if (/(?:^|\/)(?:fixtures|__fixtures__|__tests__|e2e)\//.test(m[1]) || /(?:^|\/)(?:fixtures|e2e)$/.test(m[1]) || /(?:^|\/)selftest(?:\.[cm]?[jt]sx?)?$|\.(?:selftest|test|spec|acceptance)(?:\.[cm]?[jt]sx?)?$/.test(m[1])) stray.push(`${f} -> ${m[1]}`);
    }
  }
  check('no production source imports a fixtures, e2e or self-test module', stray.length === 0, stray.slice(0, 5));
}

// --- the floor: the rollback switch
{
  const docs = [{ status: 'modified', path: 'docs/a.md' }];
  check('floor T2 lifts a docs diff', classifyDiff(docs, { floor: 'T2' }).tier === 'T2' && classifyDiff(docs, { floor: 'T2' }).reasons.some((x) => x.includes('floor T2')));
  check('floor T1 lifts to T1', classifyDiff(docs, { floor: 'T1' }).tier === 'T1');
  check('floor never lowers', classifyDiff([{ status: 'modified', path: 'package.json' }], { floor: 'T3' }).tier === 'T1');
  let threw = false;
  try {
    classifyDiff(docs, { floor: 'T9' });
  } catch {
    threw = true;
  }
  check('a bad floor throws', threw);
}

// --- the CLI against temp git repos and a fake gh
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'review-tier-'));
process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));
const run = (args, { cwd = ROOT, env = {} } = {}) => {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, DODD_REVIEW_TIER_FLOOR: '', DODD_GH_ACCOUNTS: '', GH_TOKEN: 'fake', ...env },
  });
  let json = null;
  try {
    json = JSON.parse(r.stdout);
  } catch {
    // stays null
  }
  return { code: r.status, json, out: r.stdout, err: r.stderr };
};

// usage errors and read errors exit 2 with nothing on stdout
for (const args of [[], ['--base', 'a'], ['--head', 'a'], ['--pr', '1'], ['--repo', 'o/r'], ['--base', 'a', '--head', 'b', '--pr', '1', '--repo', 'o/r'], ['--nope'], ['--pr'], ['--pr', 'x', '--repo', 'o/r'], ['--pr', '1', '--repo', 'bad repo'], ['--pr', '1.5', '--repo', 'o/r'], ['--pr', '0', '--repo', 'o/r'], ['--base', 'no-such-ref', '--head', 'HEAD'], ['--base', '--evil', '--head', 'HEAD'], ['--base', 'HEAD', '--head', 'HEAD', '--floor', 'T9']]) {
  const r = run(args);
  check(`exit 2 with no output: ${args.join(' ') || '(no args)'}`, r.code === 2 && r.out === '' && /review-tier:/.test(r.err), r);
}
check('a bad floor in the environment is exit 2', run(['--base', 'HEAD', '--head', 'HEAD'], { env: { DODD_REVIEW_TIER_FLOOR: 'T7' } }).code === 2);

const gitIn = (cwd, ...args) => {
  const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=test', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { cwd, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
};
const repo = path.join(tmp, 'repo');
fs.mkdirSync(repo);
gitIn(repo, 'init', '-q', '-b', 'main');
const put = (rel, text = 'x\n') => {
  fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
  fs.writeFileSync(path.join(repo, rel), text);
  gitIn(repo, 'add', '--', rel);
};
put('docs/a.md', 'a\n');
put('docs/old name.md', 'one\ntwo\nthree\nfour\nfive\nsix\nseven\neight\n');
put('ops/tool.mjs', 'export {};\n');
put('app/styles/s.css', '.a{color:red}\n');
put('package.json', '{}\n');
gitIn(repo, 'commit', '-q', '-m', 'base');
const branchFrom = (name, mutate) => {
  gitIn(repo, 'checkout', '-q', '-b', name, 'main');
  mutate(); // each case stages its own change (an index-only entry would not survive add -A)
  gitIn(repo, 'commit', '-q', '-m', name);
  gitIn(repo, 'checkout', '-q', 'main');
};
const gitCase = (name, mutate, expectTier, check2) => {
  branchFrom(name, mutate);
  const r = run(['--base', 'main', '--head', name, '--cwd', repo]);
  check(`git source: ${name} is ${expectTier}`, r.code === 0 && r.json?.tier === expectTier, r);
  if (check2) check2(r.json);
};
gitCase('docs-only', () => put('docs/a.md', 'changed\n'), 'T3');
gitCase('docs-unicode-spaces', () => put('docs/ünï new file.md', 'x\n'), 'T3', (j) => check('git source keeps odd names intact', j.files[0].path === 'docs/ünï new file.md', j.files));
gitCase('docs-delete', () => gitIn(repo, 'rm', '-q', 'docs/a.md'), 'T3');
gitCase('add-code', () => put('ops/new.mjs'), 'T2');
gitCase('edit-workflow', () => put('.github/workflows/ci.yml', 'name: x\n'), 'T1');
gitCase('edit-manifest', () => put('package.json', '{"a":1}\n'), 'T1');
gitCase('rename-docs', () => {
  gitIn(repo, 'mv', 'docs/old name.md', 'docs/new name.md');
}, 'T3', (j) => check('git source reports the rename', j.files.length === 1 && j.files[0].from === 'docs/old name.md', j.files));
gitCase('rename-code-into-docs', () => {
  gitIn(repo, 'mv', 'ops/tool.mjs', 'docs/tool.md');
}, 'T2');
gitCase('css-clean', () => put('app/styles/s.css', '.a{color:blue}\n'), 'T3');
gitCase('svg-plain', () => put('docs/p.svg', '<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0"/></svg>\n'), 'T3');
gitCase('svg-script', () => put('docs/p.svg', '<svg><script>x</script></svg>\n'), 'T2');
gitCase('css-import', () => put('app/styles/s.css', '@import "https://x.example/a.css";\n'), 'T2');
gitCase('docs-symlink', () => {
  const sha = spawnSync('git', ['hash-object', '-w', '--stdin'], { cwd: repo, input: 'ops/tool.mjs', encoding: 'utf8' }).stdout.trim();
  gitIn(repo, 'update-index', '--add', '--cacheinfo', `120000,${sha},docs/link.md`);
}, 'T1');
gitCase('docs-submodule', () => {
  gitIn(repo, 'update-index', '--add', '--cacheinfo', `160000,${'a'.repeat(40)},docs/sub`);
}, 'T1');
// the range is a merge-base diff, as a pull request shows it: later work on the base does not count
{
  branchFrom('feature-docs', () => put('docs/f.md'));
  gitIn(repo, 'checkout', '-q', 'main');
  put('ops/main-only.mjs');
  gitIn(repo, 'commit', '-q', '-m', 'main moves on');
  const r = run(['--base', 'main', '--head', 'feature-docs', '--cwd', repo]);
  check('git source diffs from the merge base', r.code === 0 && r.json?.tier === 'T3' && r.json.files.length === 1, r);
}
{
  const r = run(['--base', 'main', '--head', 'docs-only', '--cwd', repo], { env: { DODD_REVIEW_TIER_FLOOR: 'T2' } });
  check('the floor from the environment applies', r.json?.tier === 'T2' && r.json.floor === 'T2', r);
  const r2 = run(['--base', 'main', '--head', 'docs-only', '--cwd', repo, '--floor', 'T1']);
  check('--floor applies', r2.json?.tier === 'T1', r2);
  const r3 = run(['--base', 'main', '--head', 'edit-manifest', '--cwd', repo, '--floor', 'T3'], { env: { DODD_REVIEW_TIER_FLOOR: 'T2' } });
  check('a floor cannot lower a T1 diff', r3.json?.tier === 'T1', r3);
  const r4 = run(['--base', 'main', '--head', 'main', '--cwd', repo]);
  check('an empty git diff is T2', r4.code === 0 && r4.json?.tier === 'T2' && r4.json.files.length === 0, r4);
  check('a non-repository cwd is exit 2', run(['--base', 'main', '--head', 'docs-only', '--cwd', tmp]).code === 2);
  check('output shape', r2.json && r2.json.source.kind === 'git' && Array.isArray(r2.json.reasons) && Array.isArray(r2.json.files));
}

// the gh source, against a fake gh that answers the three GETs it makes
const FAKE = path.join(tmp, 'fake-gh.mjs');
fs.writeFileSync(FAKE, `
import fs from 'node:fs';
const s = JSON.parse(fs.readFileSync(process.env.FAKE_GH_SCENARIO, 'utf8'));
const a = process.argv.slice(2);
if (s.fail === 'all') { console.error('HTTP 502: bad gateway'); process.exit(1); }
const url = a.find((x) => x.startsWith('repos/')) || '';
if (/\\/pulls\\/\\d+$/.test(url)) { if (s.fail === 'meta') { console.error('not found'); process.exit(1); } console.log(JSON.stringify(s.meta)); }
else if (/\\/pulls\\/\\d+\\/files/.test(url)) {
  if (!a.includes('--paginate') || !a.includes('--jq')) { console.error('expected --paginate --jq'); process.exit(1); }
  if (s.fail === 'files') { console.error('rate limited'); process.exit(1); }
  if (s.garbage) { console.log('not json'); process.exit(0); }
  for (const f of s.files) console.log(JSON.stringify({ filename: f.filename, status: f.status, previous_filename: f.previous_filename ?? null, changes: f.changes ?? 1, patch: /[.](css|svg)$/i.test(f.filename) ? (f.patch ?? null) : null }));
}
else if (/\\/git\\/trees\\//.test(url)) { if (s.fail === 'tree') { console.error('gone'); process.exit(1); } console.log(JSON.stringify(s.tree)); }
else { console.error('unexpected ' + a.join(' ')); process.exit(1); }
`);
const HEAD = 'b'.repeat(40);
const scenario = (files, { modes = {}, truncated = false, count, fail, garbage, noHead = false, extraTree = true } = {}) => {
  const file = path.join(tmp, `scenario-${Math.random().toString(36).slice(2)}.json`);
  const tree = { truncated, tree: files.filter((f) => f.status !== 'removed' && !(f.filename in modes && modes[f.filename] === null)).map((f) => ({ path: f.filename, mode: modes[f.filename] ?? '100644', type: 'blob' })) };
  if (!extraTree) tree.tree = [];
  fs.writeFileSync(file, JSON.stringify({ meta: { head: { sha: noHead ? 'x' : HEAD }, changed_files: count ?? files.length }, files, tree, fail, garbage }));
  return file;
};
const ghRun = (sc, args = ['--pr', '7', '--repo', 'Org/repo'], env = {}) => run(args, { env: { DODD_GH_BIN: FAKE, FAKE_GH_SCENARIO: sc, ...env } });
{
  let r = ghRun(scenario([{ filename: 'docs/a.md', status: 'modified' }, { filename: 'changelog/unreleased/2026-12-18-x.md', status: 'added' }]));
  check('gh source: docs is T3', r.code === 0 && r.json?.tier === 'T3' && r.json.source.pr === 7 && r.json.source.repo === 'Org/repo', r);
  r = ghRun(scenario([{ filename: 'docs/a.md', status: 'modified' }, { filename: 'ops/new.mjs', status: 'added' }]));
  check('gh source: docs + code is T2', r.json?.tier === 'T2', r);
  r = ghRun(scenario([{ filename: '.github/workflows/ci.yml', status: 'modified' }]));
  check('gh source: workflow is T1', r.json?.tier === 'T1', r);
  r = ghRun(scenario([{ filename: 'docs/b.md', previous_filename: 'ops/a.mjs', status: 'renamed' }]));
  check('gh source: rename of code into docs is not T3', r.json?.tier === 'T2' && r.json.files[0].from === 'ops/a.mjs', r);
  r = ghRun(scenario([{ filename: 'docs/b.md', previous_filename: 'docs/a.md', status: 'renamed' }]));
  check('gh source: rename of docs is T3', r.json?.tier === 'T3', r);
  r = ghRun(scenario([{ filename: 'docs/link.md', status: 'added' }], { modes: { 'docs/link.md': '120000' } }));
  check('gh source: a symlink at a docs path is T1', r.json?.tier === 'T1', r);
  r = ghRun(scenario([{ filename: 'docs/sub', status: 'added' }], { modes: { 'docs/sub': '160000' } }));
  check('gh source: a submodule is T1', r.json?.tier === 'T1', r);
  r = ghRun(scenario([{ filename: 'docs/a.md', status: 'removed' }]));
  check('gh source: a removed docs file needs no tree entry', r.json?.tier === 'T3', r);
  r = ghRun(scenario([{ filename: 'app/s.css', status: 'modified', patch: '@@ -1 +1 @@\n+.a{color:red}' }]));
  check('gh source: clean css is T3', r.json?.tier === 'T3', r);
  r = ghRun(scenario([{ filename: 'app/s.css', status: 'modified', patch: '@@ -1 +1 @@\n+@import "x.css";' }]));
  check('gh source: css @import is T2', r.json?.tier === 'T2', r);
  r = ghRun(scenario([{ filename: 'app/s.css', status: 'modified' }]));
  check('gh source: css without a patch is T2', r.json?.tier === 'T2', r);
  r = ghRun(scenario([{ filename: 'docs/assets/a.svg', status: 'modified', patch: '@@ -1 +1 @@\n+<svg><path d=\"M0 0\"/></svg>' }]));
  check('gh source: a plain svg under docs is T3', r.json?.tier === 'T3', r);
  r = ghRun(scenario([{ filename: 'docs/assets/a.svg', status: 'modified', patch: '@@ -1 +1 @@\n+<svg><script/></svg>' }]));
  check('gh source: a scripted svg is T2', r.json?.tier === 'T2', r);
  r = ghRun(scenario([{ filename: 'docs/a.md', status: 'modified' }]), undefined, { DODD_REVIEW_TIER_FLOOR: 'T2' });
  check('gh source: the floor applies', r.json?.tier === 'T2', r);
  r = ghRun(scenario([]));
  check('gh source: no files is T2', r.json?.tier === 'T2', r);
  // read errors fail closed
  for (const [what, sc] of [
    ['gh failing', scenario([{ filename: 'docs/a.md', status: 'modified' }], { fail: 'all' })],
    ['the pull request unreadable', scenario([{ filename: 'docs/a.md', status: 'modified' }], { fail: 'meta' })],
    ['the file list unreadable', scenario([{ filename: 'docs/a.md', status: 'modified' }], { fail: 'files' })],
    ['the tree unreadable', scenario([{ filename: 'docs/a.md', status: 'modified' }], { fail: 'tree' })],
    ['a garbled file list', scenario([{ filename: 'docs/a.md', status: 'modified' }], { garbage: true })],
    ['an incomplete file list', scenario([{ filename: 'docs/a.md', status: 'modified' }], { count: 3 })],
    ['a truncated tree', scenario([{ filename: 'docs/a.md', status: 'modified' }], { truncated: true })],
    ['a file missing from the tree', scenario([{ filename: 'docs/a.md', status: 'modified' }], { extraTree: false })],
    ['a missing head sha', scenario([{ filename: 'docs/a.md', status: 'modified' }], { noHead: true })],
    ['an unknown change status', scenario([{ filename: 'docs/a.md', status: 'mystery' }])],
  ]) {
    const e = ghRun(sc);
    check(`gh source: ${what} is exit 2 with no output`, e.code === 2 && e.out === '', e);
  }
  check('gh source: no gh at all is exit 2', run(['--pr', '1', '--repo', 'o/r'], { env: { DODD_GH_BIN: path.join(tmp, 'missing.mjs'), FAKE_GH_SCENARIO: '' } }).code === 2);
}

console.log(`review-tier selftest: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
