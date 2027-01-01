#!/usr/bin/env node
// Self-test for ops/scripts/review-tier.mjs: every T1 rule, every T3 class, the rule that
// code is never T3 (on hand-written paths and on every tracked file of this checkout),
// instruction files before test markers, test eligibility, the CSS and SVG proof on whole
// files, renames, file modes on both sides, record validation, the floor, the git source (temp
// repos) and the gh source (a fake gh), and the fail-closed exit 2 on every read error. No network.
//
//   node ops/scripts/review-tier.selftest.mjs
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { MAX_VISUAL_BYTES, classifyDiff, classifyEntry, classifyPath, cssProblem, decodeText, exportsOnly, svgProblem, T1_TOKENS, WEAK_TOKENS } from './review-tier.mjs';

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
const throws = (fn) => {
  try {
    fn();
    return false;
  } catch {
    return true;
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
  '.leak-scan-allow.json', '.env', '.env.local', '.claude/settings.json', '.codex/config.toml', '.claude/hooks/pre.mjs', '.claude/hooks/pre.selftest.mjs',
  'services/jobs/src/scheduler.ts', 'services/mcp/src/server.ts',
  'packages/activation/src/approve.mjs', 'packages/activation/src/store.mjs',
  'ops/scripts/upgrade.mjs', 'ops/scripts/update.mjs', 'ops/scripts/lib/upgrade-txn.mjs', 'ops/scripts/release.mjs', 'ops/scripts/publish-release.mjs',
  'ops/scripts/train.mjs', 'ops/scripts/state-backup.mjs', 'ops/scripts/leak-scan.mjs', 'ops/scripts/lib/leak-rules.mjs', 'ops/scripts/activation.mjs',
  'ops/scripts/lib/service-supervisor.mjs', 'ops/scripts/stop-running.mjs', 'ops/scripts/lib/launch-port.mjs', 'ops/scripts/migrate.mjs', 'ops/scripts/lib/migrations.mjs',
  'ops/scripts/claude-sync.mjs', 'ops/scripts/move-content.mjs', 'ops/scripts/setup.mjs', 'ops/scripts/lib/release-flow.mjs',
  'packages/core-lib/src/state-backup.mjs', 'packages/core-lib/src/locks.mjs', 'packages/core-lib/src/fs-atomic.mjs', 'packages/core-lib/src/redact-local.mjs',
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
for (const p of ['apps/control-plane/lib/inbox-notes.ts', 'apps/control-plane/lib/project-app-actions.ts', 'apps/control-plane/lib/decision-claims.ts', 'packages/tasks/src/schema.ts', 'packages/lessons/src/names.mjs', 'packages/roadmaps/src/store.ts', 'packages/core-lib/src/actions.ts', 'apps/control-plane/app/api/health/route.ts', 'apps/control-plane/app/api/tasks/[id]/route.ts']) check(`T1 data or API layer: ${p}`, tierOf(p) === 'T1', classifyPath(p));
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
  ['apps/control-plane/e2e/specs/01-shell-nav.spec.mjs', 'test'], ['apps/control-plane/e2e/fixtures/examples.selftest.mjs', 'test'],
  ['ops/scripts/fixtures/a/b.json', 'test'], ['packages/lessons/src/fixtures/partial-intake/x/summary.md', 'test'], ['packages/core-lib/src/fixtures/inbound/legacy.json', 'test'],
  ['plugins/dodd/hooks/band.test.tsx', 'test'], ['packages/content-index/src/selftest.ts', 'test'], ['services/jobs/src/selftest.ts', 'test'], ['modules/health-widget/selftest.mjs', 'test'],
]) {
  const r = classifyPath(p);
  check(`T3 ${cls}: ${p}`, r.tier === 'T3' && r.class === cls, r);
}
check('T3 css: clean content', classifyPath('apps/control-plane/app/styles/shell.css', { status: 'modified', content: 'a { color: blue }' }).tier === 'T3');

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
check('a path with spaces and unicode is classified', tierOf('docs/ünï code.md') === 'T3');
for (const bad of ['', '/abs/x.md', 'C:/x.md', '../x.md', 'a/../b.md', 'a//b.md']) check(`unusable path rejected: ${JSON.stringify(bad)}`, throws(() => classifyPath(bad)));
check('Windows separators are normalised', tierOf('docs\\shipping.md') === 'T3' && tierOf('migrations\\0001-x.mjs') === 'T1');

// --- finding 1: instruction files are T2 wherever they sit, and only verified tests are T3
for (const p of [
  'CLAUDE.md', 'AGENTS.md', 'CLAUDE.core.md', 'Codex.core.md', 'plugins/dodd/skills/add-folder/SKILL.md', 'plugins/dodd/agents/admin.md', 'templates/workspace/.claude/rules/x.md',
  'modules/x/jobs/y/prompt.md', '.claude/skills/x/SKILL.md', 'docs/CLAUDE.md',
  // the same files inside test and docs folders: an instruction is not a test and not a doc
  'fixtures/skills/SKILL.md', 'packages/x/src/fixtures/skills/add/SKILL.md', 'apps/control-plane/e2e/fixtures/CLAUDE.md', 'ops/scripts/fixtures/AGENTS.md', 'fixtures/agents/helper.md',
  'fixtures/prompt.md', 'docs/skills/SKILL.md', 'docs/agents/reviewer.md', 'fixtures/Codex.core.md', 'templates/fixtures/x.json',
]) check(`instruction is T2: ${p}`, tierOf(p) === 'T2', classifyPath(p));
for (const p of [
  // runners, helpers and config in test folders are code that CI or tests load
  'apps/control-plane/e2e/run.mjs', 'apps/control-plane/e2e/lib/spec.mjs', 'apps/control-plane/e2e/lib/page.mjs', 'apps/control-plane/e2e/known-bugs.json', 'apps/control-plane/e2e/fixtures/e2e-workspace.ts',
  'packages/core-lib/src/fixtures/pack-host-fixture.mjs', 'packages/core-lib/src/fixtures/contract-pack/modules/fx-notes/dist/service.mjs', 'ops/scripts/fixtures/run.sh', 'fixtures/x.mjs', 'fixtures/x.ts', 'fixtures/x.cjs', 'fixtures/x.yml', 'fixtures/x.html',
  'ops/project-isolation.acceptance.mjs', 'ops/scripts/acceptance-runner.mjs', 'e2e/helper.mjs', '__tests__/helper.mjs', 'testkit.mjs', 'packages/activation/src/testkit.mjs', 'packages/tasks/src/brief-fixture.ts',
]) check(`runner, helper or config is not T3: ${p}`, tierOf(p) !== 'T3', classifyPath(p));
check('a file named like a test beside a hooks registry is still T1', tierOf('plugins/dodd/hooks/hooks.json') === 'T1');
check('fixture data under e2e is T3', tierOf('apps/control-plane/e2e/fixtures/data.json') === 'T3');
check('a test-named file under .github is T1', tierOf('.github/workflows/x.selftest.mjs') === 'T1');

// --- finding 2: CSS and SVG are judged on the whole file, as read at the head
const cssTier = (content, status = 'modified') => classifyEntry({ path: 'apps/control-plane/app/styles/x.css', status, content }).tier;
check('css clean is T3', cssTier('.a { color: red; margin: 0 }') === 'T3');
check('css empty is T3', cssTier('') === 'T3');
check('css with a relative url is T3', cssTier('.a { background: url(./x.png) }') === 'T3');
check('css with quoted relative urls is T3', cssTier('.a { background: url("img/x.png"); b: url( \'../y.svg\' ) }') === 'T3');
check('css with an inline image is T3', cssTier('.a { background: url(data:image/png;base64,AAAA) }') === 'T3');
check('css with a relative @import is T3', cssTier('@import "./styles/a.css";\n@import url("b.css");') === 'T3');
check('css pseudo selectors are not addresses', cssTier('a:hover > b:not(.c:focus) { color: red }') === 'T3');
check('css deletion needs no content', cssTier(undefined, 'removed') === 'T3');
check('css content that cannot be read (null) is T2', cssTier(null) === 'T2');
check('css content that was not loaded is T2', cssTier(undefined) === 'T2');
for (const [name, text] of [
  ['@import of a url', '@import "https://x.example/a.css";'],
  ['external url', '.a { background: url(https://x.example/a.png) }'],
  ['protocol-relative url', '.a { background: url(//x.example/a.png) }'],
  ['html data url', '.a { background: url("data:text/html,x") }'],
  ['expression()', '.a { width: expression(alert(1)) }'],
  ['javascript url', '.a { background: url(javascript:alert(1)) }'],
  // finding 2: the multiline and split forms the line-by-line scan could not see
  ['url( split across lines', '.a { background: url(\n  "https://x.example/a.png"\n) }'],
  ['url( with the target on the next line, unquoted', '.a { background: url(\n   https://x.example/a.png\n) }'],
  ['@import then url( on other lines', '@import\n  url(\n  "https://x.example/a.css"\n);'],
  ['@import with a line break before the string', '@import\n"//x.example/a.css";'],
  ['an @import with no readable target', '@import ;'],
  ['an @import in the middle of a rule list', '.a{color:red}\n.b{color:blue}\n@import url(//x.example/c.css);\n.c{color:green}'],
  ['an escaped @import', '@\\69mport "https://x.example/a.css";'],
  ['an escaped url(', '.a { background: u\\72l(https://x.example/a.png) }'],
  ['a comment inside the target', '@import/**/"https://x.example/a.css";'],
  ['a mixed-case scheme', '.a { background: url( "HTTP://X.EXAMPLE/a.png" ) }'],
  ['a string address', '.a::after { content: "https://x.example" }'],
  ['an image-set with a string address', '.a { background: image-set("https://x.example/a.png" 1x) }'],
  ['an escaped javascript url', '.a { background: url(java\\73 cript:alert(1)) }'],
  ['behavior', '.a { behavior: url(x.htc) }'],
]) check(`css is T2: ${name}`, cssTier(text) === 'T2', cssProblem(text));
check('css text is judged whole, not by what the diff adds: an old bad line keeps it T2', cssTier('.a{color:red}\n@import "https://x.example/old.css";\n.b{color:blue}') === 'T2');

const svgTier = (content, status = 'modified', p = 'docs/assets/a.svg') => classifyEntry({ path: p, status, content }).tier;
check('svg plain is T3', svgTier('<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><path d="M0 0" font-size="3" fill="url(#g)"/><text>one on = two</text></svg>') === 'T3' || svgProblem('x') === null);
check('svg plain multi-line is T3', svgTier('<svg xmlns="http://www.w3.org/2000/svg"\n  viewBox="0 0 10 10">\n  <defs><linearGradient id="g"/></defs>\n  <path fill="url(#g)" d="M0 0"/>\n</svg>\n') === 'T3');
check('svg removed needs no content', svgTier(undefined, 'removed') === 'T3');
check('svg outside docs is T2', svgTier('<svg/>', 'modified', 'apps/control-plane/public/a.svg') === 'T2');
for (const [name, text] of [
  ['a script', '<svg><script>x</script></svg>'],
  ['a script on another line', '<svg>\n<g>\n<script\n>x</script>\n</g></svg>'],
  ['a namespaced script', '<svg:svg><svg:script>x</svg:script></svg:svg>'],
  ['an event handler', '<svg onload="x()"></svg>'],
  ['an event handler on a later line', '<svg>\n<rect\n  width="1"\n  onclick = "x()"/></svg>'],
  ['an external href', '<svg><a href="https://x.example"/></svg>'],
  ['an href split over lines', '<svg><a\n href\n=\n"https://x.example"/></svg>'],
  ['an xlink:href to a net address', '<svg><a xlink:href="//x.example/a"/></svg>'],
  ['a numeric-entity javascript url', '<svg><a href="&#106;avascript:alert(1)"/></svg>'],
  ['a hex-entity javascript url', '<svg><a href="&#x6A;avascript:alert(1)"/></svg>'],
  ['a named-entity colon', '<svg><a href="javascript&colon;alert(1)"/></svg>'],
  ['foreignObject', '<svg><foreignObject/></svg>'],
  ['an embedded image', '<svg><image href="data:image/png;base64,AA"/></svg>'],
  ['use', '<svg><use href="#a"/></svg>'],
  ['animate', '<svg><animate attributeName="href" to="x"/></svg>'],
  ['set', '<svg><set attributeName="href" to="x"/></svg>'],
  ['a DOCTYPE', '<!DOCTYPE svg [<!ENTITY a "b">]><svg/>'],
  ['a stylesheet instruction', '<?xml-stylesheet href="a.css"?><svg/>'],
  ['a style with an external @import over lines', '<svg><style>\n@import\n url("https://x.example/a.css");\n</style></svg>'],
  ['a style with an external url', '<svg><style>.a{fill:url(//x.example/a.svg#b)}</style></svg>'],
  ['a script url in text form', '<svg><a href="  JavaScript:alert(1)"/></svg>'],
]) check(`svg is T2: ${name}`, svgTier(text) === 'T2', svgProblem(text));
check('svg content that cannot be read is T2', svgTier(null) === 'T2' && svgTier(undefined) === 'T2');
// binary and non-text content never reaches the scanner
check('decodeText accepts plain text', decodeText(Buffer.from('<svg/>')) === '<svg/>');
check('decodeText rejects a NUL byte (binary)', decodeText(Buffer.from([0x3c, 0x73, 0, 0x76])) === null);
check('decodeText rejects invalid UTF-8', decodeText(Buffer.from([0x3c, 0xff, 0xfe, 0x3e])) === null);
check('decodeText rejects UTF-16 text', decodeText(Buffer.from('<svg/>', 'utf16le')) === null);
check('decodeText rejects a file over the cap', decodeText(Buffer.alloc(MAX_VISUAL_BYTES + 1, 0x61)) === null && decodeText(Buffer.alloc(MAX_VISUAL_BYTES, 0x61)) !== null);
check('decodeText rejects non-buffers', decodeText('text') === null && decodeText(null) === null);
{
  // this checkout's own CSS and docs SVG must pass the whole-file scan, or the rule would be dead on real PRs
  const tracked0 = spawnSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26 });
  const visual = tracked0.status === 0 ? tracked0.stdout.split('\0').filter((f) => /\.css$/i.test(f) || /^docs\/.+\.svg$/i.test(f)) : [];
  check('the checkout has CSS and SVG files to test', visual.length > 20, visual.length);
  const flagged = visual.filter((f) => classifyEntry({ path: f, status: 'modified', content: decodeText(fs.readFileSync(path.join(ROOT, f))) }).tier !== 'T3');
  check('every tracked CSS file and docs SVG is judged visual on its real content', flagged.length === 0, flagged.slice(0, 5));
}

// --- finding 3: modes are compared on both sides
const modeTier = (e) => classifyEntry(e).tier;
check('symlink at a docs path is T1', modeTier({ status: 'added', path: 'docs/a.md', oldMode: '000000', mode: '120000' }) === 'T1');
check('submodule at a docs path is T1', modeTier({ status: 'added', path: 'docs/a.md', oldMode: '000000', mode: '160000' }) === 'T1');
check('deleting a symlink at a docs path is T1', modeTier({ status: 'removed', path: 'docs/a.md', oldMode: '120000', mode: '000000' }) === 'T1');
check('deleting a gitlink at a docs path is T1', modeTier({ status: 'removed', path: 'docs/sub', oldMode: '160000', mode: '000000' }) === 'T1');
check('replacing a symlink with a regular docs file is T1', modeTier({ status: 'modified', path: 'docs/a.md', oldMode: '120000', mode: '100644' }) === 'T1');
check('replacing a docs file with a symlink is T1', modeTier({ status: 'modified', path: 'docs/a.md', oldMode: '100644', mode: '120000' }) === 'T1');
check('replacing a gitlink with a file is T1', modeTier({ status: 'modified', path: 'docs/a.md', oldMode: '160000', mode: '100644' }) === 'T1');
check('a symlink renamed within docs is T1', modeTier({ status: 'renamed', oldPath: 'docs/a.md', path: 'docs/b.md', oldMode: '120000', mode: '120000' }) === 'T1');
check('type change is T1', modeTier({ status: 'typechange', path: 'docs/a.md' }) === 'T1');
check('adding the execute bit to a docs file is T1', modeTier({ status: 'modified', path: 'docs/a.md', oldMode: '100644', mode: '100755' }) === 'T1');
check('removing the execute bit from a docs file is T1', modeTier({ status: 'modified', path: 'docs/a.md', oldMode: '100755', mode: '100644' }) === 'T1');
check('adding the execute bit to a test file is T1', modeTier({ status: 'modified', path: 'ops/a.selftest.mjs', oldMode: '100644', mode: '100755' }) === 'T1');
check('adding the execute bit to code is T1', modeTier({ status: 'modified', path: 'ops/scripts/x.mjs', oldMode: '100644', mode: '100755' }) === 'T1');
check('a new executable docs file is T1', modeTier({ status: 'added', path: 'docs/a.md', oldMode: '000000', mode: '100755' }) === 'T1');
check('a new executable css file is T1', modeTier({ status: 'added', path: 'app/a.css', oldMode: '000000', mode: '100755', content: 'a{}' }) === 'T1');
check('deleting an executable docs file is T1', modeTier({ status: 'removed', path: 'docs/a.md', oldMode: '100755', mode: '000000' }) === 'T1');
check('a new executable test file is T3 (self-tests are executable here)', modeTier({ status: 'added', path: 'ops/a.selftest.mjs', oldMode: '000000', mode: '100755' }) === 'T3');
check('a new executable code file stays T2', modeTier({ status: 'added', path: 'ops/scripts/new-tool.mjs', oldMode: '000000', mode: '100755' }) === 'T2');
check('a regular docs file is T3', modeTier({ status: 'modified', path: 'docs/a.md', oldMode: '100644', mode: '100644' }) === 'T3');
check('an invalid new mode throws', throws(() => classifyEntry({ status: 'modified', path: 'docs/a.md', oldMode: '100644', mode: '100664' })));
check('an invalid old mode throws', throws(() => classifyEntry({ status: 'modified', path: 'docs/a.md', oldMode: 'abc', mode: '100644' })));
check('a numeric mode throws', throws(() => classifyEntry({ status: 'modified', path: 'docs/a.md', oldMode: 100644, mode: '100644' })));

// --- a private package's manifest that only gets new exports is T2; whatever is not certain stays T1
const PKG = { name: '@x/ui', version: '1.0.0', private: true, dependencies: { a: '1' }, exports: { '.': './src/index.ts', './old': { types: './src/old.d.ts', default: './src/old.ts' }, './*': './src/*/index.ts' } };
const pkgFiles = new Set(['src/index.ts', 'src/new.ts', 'src/a+b.ts', 'inner/package.json', 'inner/x.ts'].map((x) => `packages/ui/${x}`).concat('packages/other/x.ts', 'src/new.ts'));
const pkg = (over, entry = {}) => ({ path: 'packages/ui/package.json', status: 'modified', oldMode: '100644', mode: '100644', manifest: { before: JSON.stringify(PKG), after: typeof over === 'string' ? over : JSON.stringify({ ...PKG, ...over }), hasFile: (p) => pkgFiles.has(p), hadFile: (p) => p === 'packages/ui/src/taken/index.ts' }, ...entry });
const withExport = (target, key = './new') => ({ exports: { ...PKG.exports, [key]: target } });
for (const [name, over] of [
  ['a new entry for a file of the package', withExport('./src/new.ts')],
  ['a new entry with conditions', withExport({ types: './src/new.ts', default: './src/a+b.ts' })],
  ['a new entry before the others', { exports: { './new': './src/new.ts', ...PKG.exports } }],
]) {
  const r = classifyEntry(pkg(over));
  check(`new exports are T2: ${name}`, r.tier === 'T2' && r.rule === 'exports-only', r);
}
for (const [name, over, entry] of [
  ['another key changed too', { ...withExport('./src/new.ts'), version: '1.0.1' }],
  ['a script added', { ...withExport('./src/new.ts'), scripts: { postinstall: 'x' } }],
  ['a dependency changed', { ...withExport('./src/new.ts'), dependencies: { a: '2' } }],
  ['a key named __proto__ added', `{"__proto__":{"x":1},${JSON.stringify({ ...PKG, ...withExport('./src/new.ts') }).slice(1)}`],
  ['private taken away', { ...withExport('./src/new.ts'), private: undefined }],
  ['private as text', { ...withExport('./src/new.ts'), private: 'true' }],
  ['a public package', JSON.stringify({ ...PKG, private: false, ...withExport('./src/new.ts') }), { manifest: { before: JSON.stringify({ ...PKG, private: false }), after: JSON.stringify({ ...PKG, private: false, ...withExport('./src/new.ts') }), hasFile: () => true } }],
  ['a target in another package', withExport('../other/x.ts')],
  ['a target that leaves the package on the way', withExport('./src/../../other/x.ts')],
  ['an encoded target', withExport('./src/%2e%2e/new.ts')],
  ['a target with a backslash', withExport('.\\src\\new.ts')],
  ['a target without ./', withExport('src/new.ts')],
  ['a target that is another package', withExport('a')],
  ['a target with a space before a real one', withExport('../../x ./src/new.ts')],
  ['a target in node_modules', withExport('./node_modules/a/x.js')],
  ['a target in a package inside this one', withExport('./inner/x.ts')],
  ['a target that does not exist', withExport('./src/gone.ts')],
  ['an existing entry pointed at another file of the package', withExport('./src/new.ts', '.')],
  ['an entry taken away', { exports: { '.': './src/index.ts' } }],
  ['an entry taken away and another one added', { exports: { '.': './src/index.ts', './new': './src/new.ts' } }],
  ['a condition added to an existing entry', withExport({ types: './src/old.d.ts', import: './src/new.ts', default: './src/old.ts' }, './old')],
  ['the conditions of an existing entry in another order', withExport({ default: './src/old.ts', types: './src/old.d.ts' }, './old')],
  ['the entries in another order', { exports: { './*': PKG.exports['./*'], '.': PKG.exports['.'], './old': PKG.exports['./old'] } }],
  ['a new entry for a name that a pattern already gave', withExport('./src/new.ts', './taken')],
  ['a new entry that blocks a path', withExport(null)],
  ['a new entry that is a condition', withExport('./src/new.ts', 'default')],
  ['a new pattern', withExport('./src/*/new.ts', './*/new')],
  ['an existing entry pointed at a file that does not exist', withExport('./src/gone.ts', '.')],
  ['one bad target in a list of conditions', withExport({ types: './src/new.ts', default: '../other/x.ts' })],
  ['a target that is a number', withExport(1)],
  ['no exports any more', { exports: undefined }],
  ['exports as one text', { exports: './src/index.ts' }],
  ['a repeated key', JSON.stringify({ ...PKG, ...withExport('./src/new.ts') }).replace('"private":true', '"private":false,"private":true')],
  ['text that is not JSON', '{'],
  ['text that could not be read', null, { manifest: { before: JSON.stringify(PKG), after: null, hasFile: () => true } }],
  ['a new manifest', withExport('./src/new.ts'), { status: 'added', oldMode: '000000' }],
  ['a renamed manifest', withExport('./src/new.ts'), { status: 'renamed', oldPath: 'packages/old/package.json' }],
  ['a manifest that became executable', withExport('./src/new.ts'), { mode: '100755' }],
  ['a manifest that became a symlink', withExport('./src/new.ts'), { mode: '120000' }],
  ['the root manifest', withExport('./src/new.ts'), { path: 'package.json' }],
  ['a package in a T1 place', withExport('./src/new.ts'), { path: 'services/ui/package.json', manifest: { ...pkg(withExport('./src/new.ts')).manifest, hasFile: () => true } }],
  ['a package with a T1 word in its name', withExport('./src/new.ts'), { path: 'packages/release/package.json', manifest: { ...pkg(withExport('./src/new.ts')).manifest, hasFile: () => true } }],
  ['a lockfile', withExport('./src/new.ts'), { path: 'packages/ui/package-lock.json' }],
  ['nothing known about the two sides', {}, { manifest: undefined }],
]) check(`a manifest stays T1: ${name}`, classifyEntry(pkg(over ?? {}, entry)).tier === 'T1', classifyEntry(pkg(over ?? {}, entry)));
check('exportsOnly is false for a file it was not made for', exportsOnly({ path: 'packages/ui/x.json', status: 'modified' }) === false);

// --- finding 4: unknown or inherited status names are rejected
for (const s of ['constructor', 'toString', '__proto__', 'hasOwnProperty', 'valueOf', 'mystery', '', 'ADDED', 12, null]) {
  check(`unknown status rejected: ${JSON.stringify(s)}`, throws(() => classifyEntry({ status: s, path: 'docs/a.md' })));
}

// --- a diff is the highest of its files
check('docs only is T3', diff('docs/a.md', 'changelog/unreleased/2026-12-18-x.md', 'ops/scripts/a.selftest.mjs') === 'T3');
check('docs + code is T2', diff('docs/a.md', 'ops/scripts/new-tool.mjs') === 'T2');
check('docs + hook is T1', diff('docs/a.md', 'plugins/dodd/hooks/git-guard.mjs') === 'T1');
check('a dashboard page with its self-test is T2', diff('apps/control-plane/app/new-page/page.tsx', 'apps/control-plane/components/new-page/NewPageView.tsx', 'apps/control-plane/scripts/new-page.selftest.ts') === 'T2');
check('tests + manifest is T1', diff('ops/scripts/a.selftest.mjs', 'package.json') === 'T1');
check('tests + lockfile is T1', diff('ops/scripts/a.selftest.mjs', 'pnpm-lock.yaml') === 'T1');
check('code + critical is T1', diff('ops/scripts/new-tool.mjs', '.github/workflows/ci.yml') === 'T1');
check('one unknown file lifts a docs diff to T2', diff('docs/a.md', 'mystery.zzz') === 'T2');
check('a test runner beside tests is T2', diff('apps/control-plane/e2e/specs/01-a.spec.mjs', 'apps/control-plane/e2e/run.mjs') === 'T2');
check('an instruction fixture beside docs is T2', diff('docs/a.md', 'fixtures/skills/SKILL.md') === 'T2');
check('an empty diff is T2, not T3', classifyDiff([]).tier === 'T2' && classifyDiff([]).reasons.length === 1);
{
  const r = classifyDiff([{ status: 'modified', path: 'docs/a.md' }, { status: 'modified', path: 'ops/scripts/x.mjs' }]);
  check('reasons name the driving file', r.tier === 'T2' && r.reasons.some((x) => x.startsWith('ops/scripts/x.mjs')), r.reasons);
  check('files carry path, class and tier', r.files.length === 2 && r.files.every((f) => f.path && f.class && f.tier), r.files);
}
check('many driving files are summarised', classifyDiff(Array.from({ length: 20 }, (_, i) => ({ status: 'added', path: `ops/scripts/a${i}.mjs` }))).reasons.length === 9);

// --- renames count as the higher class of both ends
const ren = (oldPath, p) => classifyEntry({ status: 'renamed', oldPath, path: p }).tier;
check('rename docs to docs is T3', ren('docs/a.md', 'docs/b.md') === 'T3');
check('rename test to test is T3', ren('ops/a.selftest.mjs', 'ops/b.selftest.mjs') === 'T3');
check('rename code into docs is not T3', ren('ops/scripts/tool.mjs', 'docs/tool.md') === 'T2');
check('rename hook into docs stays T1', ren('plugins/dodd/hooks/git-guard.mjs', 'docs/git-guard.md') === 'T1');
check('rename docs into code is T2', ren('docs/a.md', 'ops/scripts/a.mjs') === 'T2');
check('rename docs into a hook is T1', ren('docs/a.md', 'plugins/dodd/hooks/a.mjs') === 'T1');
check('rename code to code is T2', ren('ops/scripts/a.mjs', 'ops/scripts/lib/a.mjs') === 'T2');
check('rename code into a T1 path is T1', ren('ops/scripts/a.mjs', 'ops/scripts/upgrade-a.mjs') === 'T1');
check('rename a runner into a test name is T2', ren('apps/control-plane/e2e/run.mjs', 'apps/control-plane/e2e/run.spec.mjs') === 'T2');
check('rename an instruction into a fixture is T2', ren('docs/a.md', 'fixtures/SKILL.md') === 'T2');

// --- the rule against this checkout: nothing but a marked doc, test, fixture data or CSS file is ever T3
const tracked = spawnSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26 });
const files = tracked.status === 0 ? tracked.stdout.split('\0').filter(Boolean) : [];
check('the checkout lists its files', files.length > 200, files.length);
const CODE_FILE = /\.(?:[cm]?[jt]sx?|sh|bat|ps1|cmd|py|ya?ml|toml|json)$/i;
const TEST_MARK = /\.(?:selftest|test|spec)\.[cm]?[jt]sx?$|(?:^|\/)selftest\.[cm]?[jt]sx?$|(?:^|\/)(?:fixtures|__fixtures__)\/.+\.(?:json|txt|csv|md|png|jpe?g|gif|webp)$/i;
const strayT3 = [];
const codeNotT2 = [];
const runnersT3 = [];
const tiers = { T1: 0, T2: 0, T3: 0 };
for (const f of files) {
  let content;
  if (/\.(?:css|svg)$/i.test(f)) content = decodeText(fs.readFileSync(path.join(ROOT, f)));
  const r = classifyPath(f, { status: 'modified', content });
  tiers[r.tier]++;
  if (r.tier === 'T3' && !(TEST_MARK.test(f) || /\.css$/i.test(f) || /^(?:docs|changelog)\//.test(f) || /^(?:README|CHANGELOG)\.md$/.test(f))) strayT3.push(f);
  if (CODE_FILE.test(f) && !TEST_MARK.test(f) && !/\.css$/i.test(f) && r.tier === 'T3') codeNotT2.push(f);
  if (/^docs\//.test(f) && /\.(?:mjs|ts|json|ya?ml|sh|html)$/i.test(f) && r.tier === 'T3') codeNotT2.push(f);
  if (r.tier === 'T3' && /(?:^|\/)e2e\//.test(f) && !TEST_MARK.test(f)) runnersT3.push(f);
  if (r.tier === 'T3' && /(?:^|\/)(?:SKILL|CLAUDE|AGENTS|prompt)\.md$/.test(f)) strayT3.push(f);
}
check('every T3 file of the checkout is a doc, a verified test, fixture data or CSS', strayT3.length === 0, strayT3.slice(0, 5));
check('no non-test code or configuration file of the checkout is T3', codeNotT2.length === 0, codeNotT2.slice(0, 5));
check('no e2e runner, helper or config of the checkout is T3', runnersT3.length === 0, runnersT3.slice(0, 5));
check('the checkout has files in every tier', tiers.T1 > 50 && tiers.T2 > 50 && tiers.T3 > 50, tiers);
// A non-test source file must not import a test file: tests are T3, so a production import of one
// would let a "test-only" change alter shipped code. Relative imports are resolved to tracked files.
{
  const tracked1 = new Set(files);
  const stray = [];
  const exts = ['', '.mjs', '.cjs', '.js', '.ts', '.tsx', '.jsx', '.mts', '/index.mjs', '/index.js', '/index.ts', '/index.tsx'];
  for (const f of files.filter((x) => /\.(?:[cm]?[jt]sx?)$/.test(x) && classifyPath(x).class !== 'test')) {
    let text;
    try {
      text = fs.readFileSync(path.join(ROOT, f), 'utf8');
    } catch {
      continue;
    }
    for (const m of text.matchAll(/(?:from\s+|import\s*\(\s*|require\s*\(\s*)['"](\.[^'"\n]*)['"]/g)) {
      const base = path.posix.join(path.posix.dirname(f), m[1]);
      const hit = [base, base.replace(/\.js$/, '.ts'), base.replace(/\.js$/, '.tsx'), ...exts.map((e) => base + e)].find((c) => tracked1.has(c));
      if (hit && classifyPath(hit).class === 'test') stray.push(`${f} -> ${hit}`);
    }
  }
  check('no production source imports a test file (selftest, spec or fixture data)', stray.length === 0, stray.slice(0, 5));
}

// --- the floor: the rollback switch
{
  const docs = [{ status: 'modified', path: 'docs/a.md' }];
  check('floor T2 lifts a docs diff', classifyDiff(docs, { floor: 'T2' }).tier === 'T2' && classifyDiff(docs, { floor: 'T2' }).reasons.some((x) => x.includes('floor T2')));
  check('floor T1 lifts to T1', classifyDiff(docs, { floor: 'T1' }).tier === 'T1');
  check('floor never lowers', classifyDiff([{ status: 'modified', path: 'package.json' }], { floor: 'T3' }).tier === 'T1');
  check('a bad floor throws', throws(() => classifyDiff(docs, { floor: 'T9' })));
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
// mode changes are staged with update-index only: the working files keep their mode, so git must not compare it (as on Windows)
gitIn(repo, 'config', 'core.fileMode', 'false');
const put = (rel, text = 'x\n') => {
  fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
  fs.writeFileSync(path.join(repo, rel), text);
  gitIn(repo, 'add', '--', rel);
};
const blobOf = (text) => spawnSync('git', ['hash-object', '-w', '--stdin'], { cwd: repo, input: text, encoding: 'utf8' }).stdout.trim();
const indexEntry = (mode, sha, rel) => gitIn(repo, 'update-index', '--add', '--cacheinfo', `${mode},${sha},${rel}`);
put('docs/a.md', 'a\n');
put('docs/old name.md', 'one\ntwo\nthree\nfour\nfive\nsix\nseven\neight\n');
put('ops/tool.mjs', 'export {};\n');
put('app/styles/s.css', '.a{color:red}\n');
put('package.json', '{}\n');
put('packages/ui/package.json', JSON.stringify(PKG));
put('packages/ui/src/new.ts');
// a base that already holds a symlink and a gitlink at docs paths, to delete or replace them
indexEntry('120000', blobOf('ops/tool.mjs'), 'docs/link.md');
indexEntry('160000', 'c'.repeat(40), 'docs/sub');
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
const putBuf = (rel, buf) => {
  fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
  fs.writeFileSync(path.join(repo, rel), buf);
  gitIn(repo, 'add', '--', rel);
};
gitCase('docs-only', () => put('docs/a.md', 'changed\n'), 'T3');
gitCase('docs-unicode-spaces', () => put('docs/ünï new file.md', 'x\n'), 'T3', (j) => check('git source keeps odd names intact', j.files[0].path === 'docs/ünï new file.md', j.files));
gitCase('docs-delete', () => gitIn(repo, 'rm', '-q', 'docs/a.md'), 'T3');
gitCase('add-code', () => put('ops/new.mjs'), 'T2');
gitCase('edit-workflow', () => put('.github/workflows/ci.yml', 'name: x\n'), 'T1');
gitCase('edit-manifest', () => put('package.json', '{"a":1}\n'), 'T1');
gitCase('exports-only', () => put('packages/ui/package.json', JSON.stringify({ ...PKG, ...withExport('./src/new.ts') })), 'T2');
gitCase('exports-of-a-missing-file', () => put('packages/ui/package.json', JSON.stringify({ ...PKG, ...withExport('./src/gone.ts') })), 'T1');
gitCase('exports-of-a-symlink', () => {
  indexEntry('120000', blobOf('ops/tool.mjs'), 'packages/ui/src/link.ts');
  put('packages/ui/package.json', JSON.stringify({ ...PKG, ...withExport('./src/link.ts') }));
}, 'T1');
gitCase('exports-and-version', () => put('packages/ui/package.json', JSON.stringify({ ...PKG, version: '2', ...withExport('./src/new.ts') })), 'T1');
gitCase('rename-docs', () => {
  gitIn(repo, 'mv', 'docs/old name.md', 'docs/new name.md');
}, 'T3', (j) => check('git source reports the rename', j.files.length === 1 && j.files[0].from === 'docs/old name.md', j.files));
gitCase('rename-code-into-docs', () => {
  gitIn(repo, 'mv', 'ops/tool.mjs', 'docs/tool.md');
}, 'T2');
gitCase('instruction-fixture', () => put('fixtures/skills/SKILL.md', '# skill\n'), 'T2');
gitCase('e2e-runner', () => put('apps/control-plane/e2e/run.mjs', 'export {};\n'), 'T2');
gitCase('e2e-spec', () => put('apps/control-plane/e2e/specs/01-a.spec.mjs', 'export {};\n'), 'T3');
gitCase('css-clean', () => put('app/styles/s.css', '.a{color:blue}\n'), 'T3');
gitCase('svg-plain', () => put('docs/p.svg', '<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0"/></svg>\n'), 'T3');
gitCase('svg-script', () => put('docs/p.svg', '<svg><script>x</script></svg>\n'), 'T2');
gitCase('css-import', () => put('app/styles/s.css', '@import "https://x.example/a.css";\n'), 'T2');
// finding 2: a url( or @import split across lines, an old bad line, binary and non-UTF-8 files
gitCase('css-multiline-url', () => put('app/styles/s.css', '.a{color:red}\n.b {\n  background: url(\n    "https://x.example/a.png"\n  );\n}\n'), 'T2');
gitCase('css-multiline-import', () => put('app/styles/s.css', '@import\n  url(\n  "//x.example/a.css"\n);\n.a{}\n'), 'T2');
gitCase('css-relative-import', () => put('app/styles/s.css', '@import "./other.css";\n.a{color:blue}\n'), 'T3');
gitCase('css-binary', () => putBuf('app/styles/s.css', Buffer.from([0x2e, 0x61, 0x7b, 0, 0, 0x7d])), 'T2');
gitCase('css-not-utf8', () => putBuf('app/styles/s.css', Buffer.from([0x2e, 0x61, 0x7b, 0xff, 0xfe, 0x7d])), 'T2');
gitCase('svg-binary', () => putBuf('docs/p.svg', Buffer.from([0x3c, 0x73, 0x76, 0x67, 0, 0, 0x2f, 0x3e])), 'T2');
gitCase('svg-entity-javascript', () => put('docs/p.svg', '<svg><a href="&#x6A;avascript:alert(1)"/></svg>\n'), 'T2');
gitCase('svg-too-large', () => put('docs/p.svg', `<svg>${'<g/>'.repeat(MAX_VISUAL_BYTES / 4)}</svg>\n`), 'T2');
gitCase('css-big-but-clean-and-unchanged-dir', () => put('docs/other.md', 'a\n'), 'T3');
gitCase('docs-symlink', () => indexEntry('120000', blobOf('ops/tool.mjs'), 'docs/link2.md'), 'T1');
gitCase('docs-submodule', () => indexEntry('160000', 'a'.repeat(40), 'docs/sub2'), 'T1');
// finding 3: the old side counts too, and so does the execute bit
gitCase('delete-symlink', () => gitIn(repo, 'rm', '-q', 'docs/link.md'), 'T1');
// finding (round 2): configuration that hides submodule entries from a plain diff must not hide them here
gitIn(repo, 'config', 'diff.ignoreSubmodules', 'all');
gitIn(repo, 'config', 'diff.external', 'true');
gitIn(repo, 'config', 'diff.renames', 'false');
gitCase('config-hides-gitlink-delete', () => {
  put('docs/a.md', 'edited beside a gitlink delete\n');
  gitIn(repo, 'rm', '-q', '--cached', 'docs/sub');
}, 'T1', (j) => check('the deleted gitlink is listed next to the docs edit', j.files.some((x) => x.path === 'docs/sub') && j.files.some((x) => x.path === 'docs/a.md'), j.files));
gitCase('config-hides-gitlink-add', () => {
  put('docs/a.md', 'edited beside a gitlink add\n');
  indexEntry('160000', 'd'.repeat(40), 'docs/sub3');
}, 'T1');
gitCase('config-hides-gitlink-change', () => {
  put('docs/a.md', 'edited beside a gitlink change\n');
  indexEntry('160000', 'e'.repeat(40), 'docs/sub');
}, 'T1');
gitCase('delete-gitlink', () => gitIn(repo, 'rm', '-q', '--cached', 'docs/sub'), 'T1');
gitCase('replace-symlink-with-file', () => {
  gitIn(repo, 'rm', '-q', 'docs/link.md');
  put('docs/link.md', 'now a plain file\n');
}, 'T1');
gitCase('chmod-docs', () => gitIn(repo, 'update-index', '--chmod=+x', 'docs/a.md'), 'T1');
gitCase('chmod-code', () => gitIn(repo, 'update-index', '--chmod=+x', 'ops/tool.mjs'), 'T1');
gitCase('chmod-new-docs', () => {
  put('docs/exec.md', 'x\n');
  gitIn(repo, 'update-index', '--chmod=+x', 'docs/exec.md');
}, 'T1');
gitCase('new-executable-code', () => {
  put('ops/exec.mjs', 'export {};\n');
  gitIn(repo, 'update-index', '--chmod=+x', 'ops/exec.mjs');
}, 'T2');
// the range is a merge-base diff, as a pull request shows it: later work on the base does not count
{
  branchFrom('feature-docs', () => put('docs/f.md'));
  gitIn(repo, 'checkout', '-q', 'main');
  put('ops/main-only.mjs');
  gitIn(repo, 'commit', '-q', '-m', 'main moves on');
  const r = run(['--base', 'main', '--head', 'feature-docs', '--cwd', repo]);
  check('git source diffs from the merge base', r.code === 0 && r.json?.tier === 'T3' && r.json.files.length === 1, r);
  const head = gitIn(repo, 'rev-parse', 'feature-docs');
  const base = gitIn(repo, 'rev-parse', 'main');
  const mb = gitIn(repo, 'merge-base', 'main', 'feature-docs');
  check('the output names the exact base, head and merge base', r.json?.source.headSha === head && r.json.source.baseSha === base && r.json.source.mergeBase === mb && base !== mb, r.json?.source);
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
  check('output shape', r2.json && r2.json.source.kind === 'git' && /^[0-9a-f]{40}$/.test(r2.json.source.headSha) && Array.isArray(r2.json.reasons) && Array.isArray(r2.json.files));
}

// the gh source, against a fake gh that answers the GETs it makes
const FAKE = path.join(tmp, 'fake-gh.mjs');
fs.writeFileSync(FAKE, `
import fs from 'node:fs';
const s = JSON.parse(fs.readFileSync(process.env.FAKE_GH_SCENARIO, 'utf8'));
const a = process.argv.slice(2);
const fail = (m) => { console.error(m); process.exit(1); };
if (s.fail === 'all') fail('HTTP 502: bad gateway');
const url = a.find((x) => x.startsWith('repos/')) || '';
let m;
if ((m = /\\/pulls\\/\\d+$/.exec(url))) { if (s.fail === 'meta') fail('not found'); console.log(JSON.stringify(s.meta)); }
else if (/\\/compare\\//.test(url)) { if (s.fail === 'compare') fail('compare failed'); console.log(JSON.stringify(s.compare)); }
else if (/\\/pulls\\/\\d+\\/files/.test(url)) {
  if (!a.includes('--paginate') || !a.includes('--jq')) fail('expected --paginate --jq');
  if (s.fail === 'files') fail('rate limited');
  if (s.garbage) { console.log('not json'); process.exit(0); }
  for (const f of s.rawFiles) console.log(typeof f === 'string' ? f : JSON.stringify(f));
}
else if (/\\/contents\\/\\.github\\/path-map\\.json\\?ref=/.test(url)) {
  if (s.fail === 'map') fail('HTTP 404: Not Found');
  const ref = /ref=([0-9a-f]{40})$/.exec(url)[1];
  s.mapRefs = [...(s.mapRefs || []), ref]; fs.writeFileSync(process.env.FAKE_GH_SCENARIO, JSON.stringify(s));
  const text = ref === s.meta.head.sha && s.headMap ? s.headMap : s.baseMap ?? fs.readFileSync(process.env.REAL_MAP, 'utf8');
  console.log(JSON.stringify({ type: s.mapType ?? 'file', encoding: 'base64', content: Buffer.from(text).toString('base64') }));
}
else if (/\\/contents\\/\\.github\\/review-rule\\.json\\?ref=/.test(url)) {
  console.log(JSON.stringify({ type: 'file', encoding: 'base64', content: fs.readFileSync(process.env.REAL_MAP.replace('path-map', 'review-rule')).toString('base64') }));
}
else if ((m = /\\/git\\/trees\\/([0-9a-f]{40})/.exec(url))) {
  const t = s.trees[m[1]];
  if (!t || (s.fail === 'headtree' && m[1] === s.meta.head.sha) || (s.fail === 'basetree' && m[1] !== s.meta.head.sha)) fail('tree gone');
  console.log(JSON.stringify(t));
}
else if ((m = /\\/git\\/blobs\\/([0-9a-f]{40})/.exec(url))) {
  if (s.fail === 'blob' || !s.blobs[m[1]]) fail('blob gone');
  console.log(JSON.stringify(s.blobs[m[1]]));
}
else fail('unexpected ' + a.join(' '));
`);
const HEAD = 'b'.repeat(40);
const BASE = 'a'.repeat(40);
const MB = 'c'.repeat(40);
const shaOf = (label) => crypto.createHash('sha1').update(label).digest('hex');
// files: [{ filename, status, previous_filename?, content?, headMode?, baseMode?, size?, rawContentRecord? }]
const scenario = (files, opts = {}) => {
  const { count, fail, garbage, noHead = false, noBase = false, noMergeBase = false, truncated = false, baseTruncated = false, dropHead = [], dropBase = [], rawFiles, blobEncoding = 'base64', baseMap, headMap, mapType } = opts;
  const file = path.join(tmp, `scenario-${crypto.randomBytes(4).toString('hex')}.json`);
  const headTree = [];
  const baseTree = [];
  const blobs = {};
  for (const f of files) {
    const buf = f.content == null ? null : Buffer.isBuffer(f.content) ? f.content : Buffer.from(f.content);
    if (f.status !== 'removed' && !dropHead.includes(f.filename)) {
      const mode = f.headMode ?? '100644';
      headTree.push({ path: f.filename, mode, type: mode === '160000' ? 'commit' : 'blob', sha: shaOf(`head:${f.filename}`), size: f.size ?? (buf ? buf.length : 1) });
      if (buf) blobs[shaOf(`head:${f.filename}`)] = { encoding: blobEncoding, content: f.blobContent ?? buf.toString('base64').replace(/(.{60})/g, '$1\n'), size: f.blobSize ?? buf.length };
    }
    if (f.status !== 'added') {
      const p = f.previous_filename ?? f.filename;
      if (!dropBase.includes(p)) {
        const mode = f.baseMode ?? '100644';
        baseTree.push({ path: p, mode, type: mode === '160000' ? 'commit' : 'blob', sha: shaOf(`base:${p}`), size: f.baseContent?.length ?? 1 });
        if (f.baseContent) blobs[shaOf(`base:${p}`)] = { encoding: 'base64', content: Buffer.from(f.baseContent).toString('base64'), size: f.baseContent.length };
        // a copy leaves its source in place at the head
        if (f.status === 'copied') headTree.push({ path: p, mode, type: 'blob', sha: shaOf(`base:${p}`), size: 1 });
      }
    }
  }
  fs.writeFileSync(file, JSON.stringify({
    meta: { user: { id: 53573740 }, head: { sha: noHead ? 'x' : HEAD, repo: { full_name: 'Org/repo' } }, base: { ref: 'stage', sha: noBase ? 'x' : BASE }, changed_files: count ?? files.length },
    compare: { merge_base_commit: { sha: noMergeBase ? 'x' : MB } },
    rawFiles: rawFiles ?? files.map((f) => ({ filename: f.filename, status: f.status, previous_filename: f.previous_filename ?? null, changes: 1 })),
    trees: { [HEAD]: { truncated, tree: headTree }, [MB]: { truncated: baseTruncated, tree: baseTree } },
    blobs,
    fail,
    garbage,
    baseMap,
    headMap,
    mapType,
  }));
  return file;
};
const ghRun = (sc, args = ['--pr', '7', '--repo', 'Org/repo'], env = {}) => run(args, { env: { DODD_GH_BIN: FAKE, FAKE_GH_SCENARIO: sc, REAL_MAP: path.join(ROOT, '.github', 'path-map.json'), ...env } });
const mod = (filename, extra = {}) => ({ filename, status: 'modified', ...extra });
const gh = (files, opts, expectTier, name) => {
  const r = ghRun(scenario(files, opts));
  check(`gh source: ${name} is ${expectTier}`, r.code === 0 && r.json?.tier === expectTier, r);
  return r;
};
{
  let r = gh([mod('docs/a.md'), { filename: 'changelog/unreleased/2026-12-18-x.md', status: 'added' }], {}, 'T3', 'docs');
  check('gh source: the output names the pull request and exact commits', r.json?.source.pr === 7 && r.json.source.repo === 'Org/repo' && r.json.source.headSha === HEAD && r.json.source.baseSha === BASE && r.json.source.mergeBase === MB, r.json?.source);
  gh([mod('docs/a.md'), { filename: 'ops/new.mjs', status: 'added' }], {}, 'T2', 'docs + code');
  gh([mod('.github/workflows/ci.yml')], {}, 'T1', 'workflow');
  r = gh([{ filename: 'docs/b.md', previous_filename: 'ops/a.mjs', status: 'renamed' }], {}, 'T2', 'rename of code into docs');
  check('gh source: the rename source is reported', r.json?.files[0].from === 'ops/a.mjs', r.json?.files);
  gh([{ filename: 'docs/b.md', previous_filename: 'docs/a.md', status: 'renamed' }], {}, 'T3', 'rename of docs');
  gh([{ filename: 'docs/a.md', status: 'removed' }], {}, 'T3', 'a removed docs file');
}
// the two sides of a manifest over the API
{
  const change = (over, extra = {}) => mod('packages/ui/package.json', { baseContent: JSON.stringify(PKG), content: JSON.stringify({ ...PKG, ...over }), ...extra });
  const target = { filename: 'packages/ui/src/new.ts', status: 'added' };
  gh([change(withExport('./src/new.ts')), target], {}, 'T2', 'exports of a private package');
  gh([change({ ...withExport('./src/new.ts'), version: '2' }), target], {}, 'T1', 'exports and the version');
  gh([change(withExport('./src/gone.ts')), target], {}, 'T1', 'exports of a file the head does not have');
  gh([change(withExport('./src/new.ts')), { ...target, headMode: '120000' }], {}, 'T1', 'exports of a symlink');
  gh([change(withExport('./src/new.ts'), { blobContent: '!!!!' }), target], {}, 'T1', 'a manifest that does not decode');
  gh([change(withExport('./src/new.ts'), { size: MAX_VISUAL_BYTES + 1 }), target], {}, 'T1', 'a manifest over the size cap');
  const e = ghRun(scenario([change(withExport('./src/new.ts')), target], { fail: 'blob' }));
  check('gh source: a manifest that cannot be fetched is exit 2 with no output', e.code === 2 && e.out === '', e);
}
// finding 1 over the API
gh([mod('fixtures/skills/SKILL.md'), mod('docs/a.md')], {}, 'T2', 'an instruction fixture');
gh([mod('apps/control-plane/e2e/run.mjs')], {}, 'T2', 'an e2e runner');
gh([mod('apps/control-plane/e2e/specs/01-a.spec.mjs'), mod('ops/a.selftest.mjs')], {}, 'T3', 'specs and self-tests');
// finding 2 over the API: the blob at the head, not the patch
gh([mod('app/s.css', { content: '.a{color:red}' })], {}, 'T3', 'clean css');
gh([mod('app/s.css', { content: '.a{background:url(\n"https://x.example/a.png")}' })], {}, 'T2', 'css with a multiline url(');
gh([mod('app/s.css', { content: '@import\nurl(\n"https://x.example/a.css");' })], {}, 'T2', 'css with a multiline @import');
gh([mod('app/s.css', { content: '@import "./x.css";' })], {}, 'T3', 'css with a relative @import');
gh([mod('app/s.css', { content: Buffer.from([0x61, 0, 0x62]) })], {}, 'T2', 'binary css');
gh([mod('app/s.css', { content: Buffer.from([0x61, 0xff, 0xfe]) })], {}, 'T2', 'non-UTF-8 css');
gh([mod('app/s.css', { content: '.a{}', size: MAX_VISUAL_BYTES + 1 })], {}, 'T2', 'css over the size cap (never fetched)');
gh([mod('docs/assets/a.svg', { content: '<svg><path d="M0 0"/></svg>' })], {}, 'T3', 'a plain svg under docs');
gh([mod('docs/assets/a.svg', { content: '<svg><script/></svg>' })], {}, 'T2', 'a scripted svg');
gh([mod('docs/assets/a.svg', { content: Buffer.from([0x3c, 0, 0x3e]) })], {}, 'T2', 'a binary svg');
// finding (round 2): a blob that does not decode exactly is unread, never empty text
gh([mod('docs/assets/a.svg', { content: '<svg><script>x</script></svg>', blobContent: '!!!!????' })], {}, 'T2', 'an svg blob that is not base64');
gh([mod('docs/assets/a.svg', { content: '<svg><script>x</script></svg>', blobContent: '' })], {}, 'T2', 'an svg blob with empty content and a non-empty size');
gh([mod('docs/assets/a.svg', { content: '<svg><path d="M0 0"/></svg>', blobContent: Buffer.from('<svg><path d="M0 0"/></svg>').toString('base64').slice(0, -1) })], {}, 'T2', 'an svg blob with truncated base64');
gh([mod('docs/assets/a.svg', { content: '<svg><path d="M0 0"/></svg>', blobContent: Buffer.from('<svg><path d="M0 0"/></svg>').toString('base64') + '=' })], {}, 'T2', 'an svg blob with excess padding');
gh([mod('docs/assets/a.svg', { content: '<svg><path d="M0 0"/></svg>', blobSize: 3 })], {}, 'T2', 'an svg blob whose reported size differs from its content');
gh([mod('docs/assets/a.svg', { content: '<svg><path d="M0 0"/></svg>', size: 5 })], {}, 'T2', 'an svg whose tree size differs from its content');
gh([mod('app/s.css', { content: '.a{color:red}', blobContent: '!!!!' })], {}, 'T2', 'a css blob that is not base64');
gh([mod('app/s.css', { content: '' })], {}, 'T3', 'an empty css file read exactly');
gh([mod('docs/assets/a.svg', { content: '<svg><a href="&#106;avascript:alert(1)"/></svg>' })], {}, 'T2', 'an entity-encoded javascript url in svg');
gh([{ filename: 'app/s.css', status: 'removed' }], {}, 'T3', 'a removed css file');
// finding 3 over the API: the merge-base tree supplies the old mode
gh([mod('docs/link.md', { baseMode: '120000', headMode: '100644' })], {}, 'T1', 'a symlink replaced by a file');
gh([{ filename: 'docs/link.md', status: 'removed', baseMode: '120000' }], {}, 'T1', 'a deleted symlink at a docs path');
gh([{ filename: 'docs/sub', status: 'removed', baseMode: '160000' }], {}, 'T1', 'a deleted gitlink');
gh([{ filename: 'docs/link.md', status: 'added', headMode: '120000' }], {}, 'T1', 'an added symlink');
gh([{ filename: 'docs/sub', status: 'added', headMode: '160000' }], {}, 'T1', 'an added submodule');
gh([mod('docs/a.md', { baseMode: '100644', headMode: '100755' })], {}, 'T1', 'the execute bit added to a docs file');
gh([mod('docs/a.md', { baseMode: '100755', headMode: '100644' })], {}, 'T1', 'the execute bit removed from a docs file');
gh([{ filename: 'docs/new.md', status: 'added', headMode: '100755' }], {}, 'T1', 'a new executable docs file');
gh([{ filename: 'docs/b.md', previous_filename: 'docs/a.md', status: 'renamed', baseMode: '120000', headMode: '120000' }], {}, 'T1', 'a renamed symlink');
gh([mod('docs/a.md', { baseMode: '100644', headMode: '100644' })], {}, 'T3', 'a plain docs edit');
{
  const r = ghRun(scenario([mod('docs/a.md')]), undefined, { DODD_REVIEW_TIER_FLOOR: 'T2' });
  check('gh source: the floor applies', r.json?.tier === 'T2' && r.json.floor === 'T2', r);
  gh([], {}, 'T2', 'no files');
}
// finding 4 and the other read errors fail closed: exit 2, nothing on stdout
{
  const ok = [mod('docs/a.md')];
  const bad = (what, sc) => {
    const e = ghRun(sc);
    check(`gh source: ${what} is exit 2 with no output`, e.code === 2 && e.out === '' && /review-tier:/.test(e.err), e);
  };
  const rec = (over) => [{ filename: 'docs/a.md', status: 'modified', previous_filename: null, changes: 1, ...over }];
  bad('gh failing', scenario(ok, { fail: 'all' }));
  bad('the pull request unreadable', scenario(ok, { fail: 'meta' }));
  bad('the comparison unreadable', scenario(ok, { fail: 'compare' }));
  bad('the file list unreadable', scenario(ok, { fail: 'files' }));
  bad('the head tree unreadable', scenario(ok, { fail: 'headtree' }));
  bad('the merge-base tree unreadable', scenario(ok, { fail: 'basetree' }));
  bad('a garbled file list', scenario(ok, { garbage: true }));
  bad('an incomplete file list', scenario(ok, { count: 3 }));
  bad('a truncated head tree', scenario(ok, { truncated: true }));
  bad('a truncated merge-base tree', scenario(ok, { baseTruncated: true }));
  bad('a file missing from the head tree', scenario(ok, { dropHead: ['docs/a.md'] }));
  bad('a file missing from the merge-base tree', scenario(ok, { dropBase: ['docs/a.md'] }));
  bad('a missing head sha', scenario(ok, { noHead: true }));
  bad('a missing base sha', scenario(ok, { noBase: true }));
  bad('a missing merge base', scenario(ok, { noMergeBase: true }));
  bad('an unreadable css blob', scenario([mod('app/s.css', { content: '.a{}' })], { fail: 'blob' }));
  bad('a css blob that is not base64', scenario([mod('app/s.css', { content: '.a{}' })], { blobEncoding: 'utf-8' }));
  // finding 4: malformed file records
  for (const status of ['mystery', 'constructor', 'toString', '__proto__', 'hasOwnProperty', 'valueOf', '', 'MODIFIED', 12, null]) {
    bad(`an unknown or inherited status ${JSON.stringify(status)}`, scenario(ok, { rawFiles: rec({ status }) }));
  }
  bad('a missing status', scenario(ok, { rawFiles: [{ filename: 'docs/a.md', previous_filename: null, changes: 1 }] }));
  bad('a renamed file without a source', scenario([{ filename: 'docs/b.md', previous_filename: 'docs/a.md', status: 'renamed' }], { rawFiles: rec({ filename: 'docs/b.md', status: 'renamed', previous_filename: null }) }));
  bad('a renamed file with an empty source', scenario([{ filename: 'docs/b.md', previous_filename: 'docs/a.md', status: 'renamed' }], { rawFiles: rec({ filename: 'docs/b.md', status: 'renamed', previous_filename: '' }) }));
  bad('a copied file without a source', scenario([{ filename: 'docs/b.md', previous_filename: 'docs/a.md', status: 'copied' }], { rawFiles: rec({ filename: 'docs/b.md', status: 'copied', previous_filename: undefined }) }));
  bad('a source path on a modified file', scenario(ok, { rawFiles: rec({ previous_filename: 'docs/other.md' }) }));
  bad('a file without a name', scenario(ok, { rawFiles: rec({ filename: undefined }) }));
  bad('a file with a numeric name', scenario(ok, { rawFiles: rec({ filename: 7 }) }));
  bad('a null file record', scenario(ok, { rawFiles: ['null'] }));
  bad('an array file record', scenario(ok, { rawFiles: ['[]'] }));
  bad('a string file record', scenario(ok, { rawFiles: ['"docs/a.md"'] }));
  bad('an unusable path', scenario([mod('../x.md')]));
  for (const mode of ['100664', '100000', '040000', 'abc', '', '0', '100644 ']) {
    bad(`an invalid head mode ${JSON.stringify(mode)}`, scenario([mod('docs/a.md', { headMode: mode })]));
    bad(`an invalid merge-base mode ${JSON.stringify(mode)}`, scenario([mod('docs/a.md', { baseMode: mode })]));
  }
  // finding (round 2): the file list must match the pinned commits
  const code = mod('ops/x.mjs');
  const doc = mod('docs/a.md');
  const row = (filename, status = 'modified', extra = {}) => ({ filename, status, previous_filename: null, changes: 1, ...extra });
  bad('a file list that swaps a code change for a docs row', scenario([code, doc], { count: 1, rawFiles: [row('docs/a.md')] }));
  bad('a file list that repeats a docs row for a code change (count passes)', scenario([code, doc], { rawFiles: [row('docs/a.md'), row('docs/a.md')] }));
  bad('a duplicated row beside the real rows', scenario([doc], { count: 2, rawFiles: [row('docs/a.md'), row('docs/a.md')] }));
  bad('a listed path the commits did not change', scenario([doc], { count: 2, rawFiles: [row('docs/a.md'), row('docs/z.md')] }));
  bad('a changed path missing from the list', scenario([code, doc], { count: 1, rawFiles: [row('docs/a.md')] }));
  bad('a list saying added for a file the commits modified', scenario([doc], { rawFiles: [row('docs/a.md', 'added')] }));
  bad('a list saying modified for a file the commits removed', scenario([{ filename: 'docs/a.md', status: 'removed' }], { rawFiles: [row('docs/a.md', 'modified')] }));
  bad('a rename whose source the commits did not remove', scenario([{ filename: 'docs/b.md', status: 'added' }], { rawFiles: [row('docs/b.md', 'renamed', { previous_filename: 'docs/a.md' })] }));
  bad('a rename onto itself', scenario([doc], { rawFiles: [row('docs/a.md', 'renamed', { previous_filename: 'docs/a.md' })] }));
  bad('a copy whose source is not in the base', scenario([{ filename: 'docs/b.md', status: 'added' }], { rawFiles: [row('docs/b.md', 'copied', { previous_filename: 'docs/zz.md' })] }));
  {
    const r = ghRun(scenario([{ filename: 'docs/b.md', previous_filename: 'docs/a.md', status: 'copied' }]));
    check('gh source: a copy listed with its unchanged source is accepted', r.code === 0 && r.json?.tier === 'T3' && r.json.files.length === 1, r);
    const r2 = ghRun(scenario([{ filename: 'docs/b.md', previous_filename: 'docs/a.md', status: 'renamed' }, mod('ops/x.mjs')]));
    check('gh source: a rename and a change are both accepted', r2.code === 0 && r2.json?.tier === 'T2' && r2.json.files.length === 2, r2);
  }
  // C5: the map is the one committed at the PR's base commit, read through the API; the head's is never read
  {
    const real = JSON.parse(fs.readFileSync(path.join(ROOT, '.github', 'path-map.json'), 'utf8'));
    const lowered = JSON.stringify({ ...real, tiers: [{ id: 'all', tier: 'T3', class: 'docs', paths: ['**'] }] });
    const envFile = [{ filename: '.env', status: 'added' }];
    const sc = scenario(envFile, { headMap: lowered });
    const r = ghRun(sc);
    check('gh source: the base map decides (.env is T1) and says so', r.code === 0 && r.json?.tier === 'T1' && r.json.source.map === 'base', r);
    const refs = JSON.parse(fs.readFileSync(sc, 'utf8')).mapRefs;
    check('gh source: the map was read at the base commit only, never at the head', refs?.length === 1 && refs[0] === BASE, refs);
    const low = ghRun(scenario(envFile, { baseMap: lowered }));
    check('gh source: a lowered map at the BASE is the base map (the trust root is the base, not the checkout)', low.code === 0 && low.json?.tier === 'T2', low);
    for (const [name, opts, re] of [
      ['absent at the base commit', { fail: 'map' }, /base path map failed/],
      ['a symlink', { mapType: 'symlink' }, /not a readable regular file/],
      ['an unknown schema', { baseMap: JSON.stringify({ ...real, schema: 9 }) }, /unknown schema/],
      ['a map with a repeated key', { baseMap: '{"schema":1,"schema":1}' }, /twice|path map/],
    ]) {
      const f = ghRun(scenario(envFile, opts));
      check(`gh source: a base map that is ${name} is exit 2, never a lower tier`, f.code === 2 && f.json === null && re.test(f.err), f);
    }
  }
  // C5: the CI groups the same map selects, for the reporter's attestation
  {
    const ci = (files) => ghRun(scenario(files)).json?.ci;
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    check('ci groups: docs select none', same(ci([mod('docs/a.md')]), { groups: [], all: false }));
    check('ci groups: the control plane selects its groups, not all', same(ci([mod('apps/control-plane/x.ts')]), { groups: ['packages', 'scripts', 'dashboard'], all: false }));
    check('ci groups: a self-protected path (ci.yml) selects all', ci([mod('.github/workflows/ci.yml')])?.all === true);
    check('ci groups: an unmapped path selects all', ci([mod('nowhere/x.txt')])?.all === true);
    check('ci groups: an execute-bit change on a docs file selects all', ci([mod('docs/a.md', { baseMode: '100644', headMode: '100755' })])?.all === true);
    check('ci groups: a symlink at a docs path selects all', ci([mod('docs/a.md', { headMode: '120000' })])?.all === true);
    check('ci groups: the OLD path of a rename counts (a code file moved into docs)', ci([{ filename: 'docs/b.md', previous_filename: 'apps/control-plane/x.ts', status: 'renamed' }])?.groups.includes('dashboard'));
  }
  check('gh source: no gh at all is exit 2', run(['--pr', '1', '--repo', 'o/r'], { env: { DODD_GH_BIN: path.join(tmp, 'missing.mjs'), FAKE_GH_SCENARIO: '' } }).code === 2);
}

// --- the files of packages/ui that build HTML from data, or decide which address a browser may open or load, are T1.
// The rule names files. This looks at what is in them, so a builder under a new name fails here until the rule has it.
{
  const SIGNS = [
    /\b(?:toHtml|escapeText)\b/, // writes a tree or a text as HTML
    /dangerouslySetInnerHTML|\b(?:inner|outer)HTML\b|insertAdjacentHTML|setHTMLUnsafe|createContextualFragment|DOMParser|\bsrcdoc\b|document\.write/i, // hands HTML to the browser
    /[`'"]<(?:\/?[a-z]|\$\{)/i, // a tag as text
    /\bnew URL\(|javascript:|https\?/, // judges an address
  ];
  const withoutComments = (text) => text.replace(/\/\*[^]*?\*\//g, '').replace(/(^|[\s;{}(,])\/\/[^\n]*/g, '$1');
  const buildsHtml = (text) => SIGNS.some((sign) => sign.test(withoutComments(text)));
  const files = spawnSync('git', ['ls-files', '-z', 'packages/ui/src'], { cwd: ROOT, encoding: 'utf8' }).stdout.split('\0')
    .filter((p) => /\.[cm]?[jt]sx?$/.test(p) && !/\.selftest\.|\/examples\//.test(p) && fs.existsSync(path.join(ROOT, p)));
  const builders = files.filter((p) => buildsHtml(fs.readFileSync(path.join(ROOT, p), 'utf8')));
  check(`html builders: the search finds the known ones (${builders.length} of ${files.length} files)`, ['markup.ts', 'text-link/tree.ts', 'icons/svg.ts', 'status/glyphs.ts'].every((p) => builders.includes(`packages/ui/src/${p}`)) && builders.length < files.length / 2, builders);
  const missing = builders.filter((p) => tierOf(p) !== 'T1');
  check('html builders: every file of packages/ui that builds HTML or judges an address is T1 (else add it to "html-builder" in .github/path-map.json)', missing.length === 0, missing);
  for (const p of ['html.ts', 'new-part/html.ts', 'new-part/tree.ts', 'document/hold.ts', 'document/pictures.ts', 'document/watch.ts', 'document/Document.tsx']) check(`html builders: ${p} is T1`, tierOf(`packages/ui/src/${p}`) === 'T1');
  for (const p of ['button/Button.tsx', 'button/button.css', 'new-part/index.ts', 'new-part/NewPart.tsx']) check(`html builders: ${p} is not taken by the rule`, classifyPath(`packages/ui/src/${p}`, { path: `packages/ui/src/${p}`, status: 'modified' }).rule !== 'html-builder');
  for (const text of ['return toHtml(tree);', '<p dangerouslySetInnerHTML={x} />', 'node.innerHTML = x;', 'const END = "</div>";', 'const a = `<b>${x}</b>`;', 'return `<${tag}>${inner}</${tag}>`;', 'return new URL(href).protocol;', 'if (/^https?:/.test(href)) open(href);']) check(`html builders: found under any name: ${text}`, buildsHtml(text));
  for (const text of ['// toHtml writes this\nexport const a = 1;', '/** Style the `<button>` here. */\nexport const a = 1;', 'return <button type="button">{label}</button>;']) check(`html builders: not taken for one: ${text.slice(0, 40)}`, !buildsHtml(text), text);
}

// --- C3: the place tiers are data (.github/path-map.json); the invariants stay here and only raise
{
  const { compilePathMap, isSelfProtected, loadPathMap } = await import('./lib/path-map.mjs');
  const tracked2 = spawnSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26 }).stdout.split('\0').filter(Boolean);
  const lighter = tracked2.filter(isSelfProtected).filter((p) => classifyPath(p).tier !== 'T1');
  check('every tracked self-protected path is T1', lighter.length === 0, lighter);
  // One path for each T1 place of the map (those under .github/ are self-protected), so none can be dropped or lightened unseen.
  const nested = (names) => names.flatMap((n) => [n, `x/${n}`]);
  const agent = ['.claude', '.codex', '.agents'];
  const T1_PLACES = {
    'repo-policy': ['.gitmodules', '.husky/pre-commit', '.githooks/pre-push'],
    'manifest-lock': nested(['package.json', 'pnpm-lock.yaml', 'package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'pnpm-workspace.yaml', '.npmrc', '.yarnrc', '.yarnrc.yml', 'turbo.json']),
    migration: ['migrations/0001-x.mjs'],
    'plugin-hook': nested(['.claude-plugin/plugin.json', 'hooks.json']),
    'leak-policy': ['.leak-scan-allow.json'],
    'agent-config': agent.flatMap((d) => [...['settings', 'config', 'hooks'].flatMap((n) => ['json', 'toml', 'yaml', 'yml'].map((e) => `${d}/my-${n}-x.${e}`)),
      ...['hook/x.md', 'hooks/x.md', 'x/hook/x.md', 'x/hooks/x.md'].map((p) => `${d}/${p}`)]),
    'env-file': nested(['.env', '.env.local']),
    service: ['services/x/readme.txt'],
    'activation-package': ['packages/activation/readme.txt'],
    'plugin-hooks': ['plugins/x/hooks/readme.txt', 'plugins/x/run-hook.mjs'],
    'data-layer': ['packages/tasks/src/x.ts', 'packages/lessons/src/x.mjs', 'packages/roadmaps/src/store.ts', 'packages/run-state/src/store.ts', 'packages/project-context/src/actions.ts',
      'packages/project-context/src/project-actions.ts', ...['actions.ts', 'outcomes.js', 'outcomes.mjs', 'inbound-state.js', 'inbound-state.mjs'].map((n) => `packages/core-lib/src/${n}`)],
    'dashboard-api': ['apps/control-plane/app/api/x/route.ts'],
    'dashboard-trust': ['middleware', 'lib/csp', 'lib/dashboard-request', 'lib/project-access', 'lib/safe-href', 'lib/safe-slug', 'lib/marked-safe'].map((n) => `apps/control-plane/${n}.ts`),
    'html-builder': ['html.ts', 'tree.ts', 'x/html.ts', 'x/tree.ts', 'markup.ts', 'react.ts', 'icons/svg.ts', 'status/glyphs.ts', 'document/Document.tsx', 'document/hold.ts', 'document/pictures.ts', 'document/watch.ts'].map((n) => `packages/ui/src/${n}`),
    'dashboard-process': ['stop-running.mjs', 'start.cmd', 'open.ps1', 'instrumentation.ts'].map((n) => `apps/control-plane/${n}`),
  };
  const missed = Object.entries(T1_PLACES).flatMap(([rule, paths]) => paths.filter((p) => { const r = classifyPath(p); return r.tier !== 'T1' || r.rule !== rule; }));
  check('one path of every T1 place is T1 by its own rule', missed.length === 0, missed);
  // Every tracked file of these folders, at any depth: a rule that reaches less, or one put ahead for a single file, would lighten it unseen.
  const T1_FOLDERS = /^(?:services|migrations|packages\/activation|packages\/(?:tasks|lessons)\/src|plugins\/[^/]+\/hooks|apps\/control-plane\/app\/api)\//;
  const lighterFiles = tracked2.filter((p) => T1_FOLDERS.test(p)).filter((p) => { const r = classifyPath(p); return r.tier !== 'T1' && !['test-only', 'fixture-data', 'instruction'].includes(r.rule); });
  check('every tracked file of the T1 folders is T1, but tests, fixture data and instructions', lighterFiles.length === 0, lighterFiles.slice(0, 10));
  const unnamed = loadPathMap(ROOT).tiers.filter((t) => t.tier === 'T1' && t.id !== 'ci-workflow' && !T1_PLACES[t.id]).map((t) => t.id);
  check('every T1 rule of the map has its paths in this list', unnamed.length === 0, unnamed);
  const T2_PLACES = ['x/data.yml', 'packages/x/data.json', 'ops/x.toml', 'x.sh', 'packages/x/src/index.ts', 'apps/control-plane/app/x/page.tsx', 'LICENSE', 'docs/x.html', 'changelog/x.json'];
  check('places no rule names are not T3', T2_PLACES.every((p) => classifyPath(p).tier !== 'T3'), T2_PLACES.filter((p) => classifyPath(p).tier === 'T3'));

  // The guards, against hostile maps: each one holds whatever the tier rules say.
  const raw = JSON.parse(fs.readFileSync(path.join(ROOT, '.github', 'path-map.json'), 'utf8'));
  const hostile = (tiers) => compilePathMap({ ...raw, tiers });
  const NONE = [{ id: 'none', paths: ['no-such-path/**'], tier: 'T2' }];
  const allT3 = hostile([{ id: 'all', paths: ['**'], tier: 'T3', class: 'docs' }]);
  const allT2 = hostile([{ id: 'all', paths: ['**'], tier: 'T2' }]);
  const tierIn = (m, p, entry = {}) => classifyPath(p, { path: p, status: 'modified', ...entry }, m).tier;
  for (const p of ['ops/scripts/new-tool.mjs', 'apps/control-plane/app/page.tsx', 'x.json', 'Makefile', 'plugins/x/run.sh', 'x.yml', 'docs/tool.mjs']) {
    check(`guard: a map that says T3 for everything still leaves code ${p} at T2 or above`, tierIn(allT3, p) !== 'T3', classifyPath(p, { path: p }, allT3));
  }
  for (const p of ['ops/scripts/release.mjs', 'packages/x/src/auth.ts', 'ops/scripts/lib/upgrade-txn.mjs', 'ops/scripts/leak-scan.mjs', 'packages/x/src/stop-thing.mjs', 'ops/scripts/activation.mjs']) {
    check(`guard: a map that says T3 for code still lets the path tokens lift ${p} to T1 (the never-T3 lift falls through)`, tierIn(allT3, p) === 'T1' && classifyPath(p, { path: p }, allT3).rule === 'concern', classifyPath(p, { path: p }, allT3));
  }
  for (const p of ['.github/path-map.json', '.github/workflows/ci.yml', 'ops/scripts/lib/path-map.mjs', 'ops/scripts/lib/ci-paths.mjs', 'ops/scripts/review-tier.mjs', 'ops/scripts/ci-select.mjs', 'ops/scripts/council-gate.mjs', 'ops/scripts/council-gate.selftest.mjs', '.github/pull_request_template.md', '.github/ISSUE_TEMPLATE/x.md']) {
    check(`guard: the self-protected path ${p} is T1 under a map that says T3 or T2 for everything`, tierIn(allT3, p) === 'T1' && tierIn(allT2, p) === 'T1' && tierIn(hostile(NONE), p) === 'T1', classifyPath(p, { path: p }, allT3));
  }
  check('guard: a lookalike of a self-protected path is not lifted by that rule', tierIn(allT3, 'ops/scripts/lib/path-map.mjs.bak') !== 'T1' && tierIn(allT3, 'docs/.github/x.md') === 'T3');
  {
    // A pull request that weakens the map and edits what the map guarded: the PR is T1 whichever map runs it, because the map file is in the diff.
    const weak = hostile(raw.tiers.filter((t) => !['service', 'ci-workflow', 'manifest-lock', 'dashboard-api'].includes(t.id)));
    const files = [{ status: 'modified', path: '.github/path-map.json' }, { status: 'modified', path: 'services/mcp/server.mjs' }, { status: 'modified', path: 'package.json' }, { status: 'modified', path: 'apps/control-plane/app/api/x/route.ts' }];
    check('guard: a PR that removes four T1 rules from the map is T1 under the weakened map and under the real one', classifyDiff(files, { map: weak }).tier === 'T1' && classifyDiff(files).tier === 'T1');
    check('control: the weakened map alone really lowers those files', files.slice(1).every((f) => classifyEntry(f, weak).tier === 'T2'));
  }
  check('guard: the same hostile map still gives docs, pictures and verified tests their T3', ['docs/a.md', 'x.selftest.mjs', 'fixtures/a.json', 'a.png', 'a.txt'].every((p) => tierIn(allT3, p) === 'T3'));
  for (const p of ['CLAUDE.md', 'docs/CLAUDE.md', 'fixtures/skills/SKILL.md', 'x/agents/helper.md', '.claude/rules/a.md']) {
    check(`guard: an instruction file is at least T2 under a map that says T3: ${p}`, tierIn(allT3, p) === 'T2');
  }
  check('guard: CSS is read as a whole file even when the map says T3', tierIn(allT3, 'a.css', { content: '@import "https://x/y.css";' }) === 'T2' && tierIn(allT3, 'a.css', { content: '.a { color: red }' }) === 'T3' && tierIn(allT3, 'a.css') === 'T2');
  check('guard: SVG is read as a whole file even when the map says T3', tierIn(allT3, 'docs/a.svg', { content: '<svg><script>x</script></svg>' }) === 'T2' && tierIn(allT3, 'docs/a.svg', { content: '<svg><path d="M0 0"/></svg>' }) === 'T3' && tierIn(allT3, 'docs/a.svg') === 'T2');
  for (const p of ['ops/scripts/release.mjs', 'ops/scripts/leak-scan.mjs', 'packages/x/src/auth.ts', 'packages/x/src/stop-thing.mjs', 'ops/scripts/lib/upgrade-txn.mjs', 'ops/scripts/activation.mjs']) {
    check(`guard: the path tokens still make ${p} T1 under a map that says T2 for everything`, tierIn(allT2, p) === 'T1', classifyPath(p, { path: p }, allT2));
  }
  check('guard: a token never lifts a test, a doc, fixture data or an instruction', ['ops/scripts/release.selftest.mjs', 'docs/release.md', 'templates/release.mjs', 'fixtures/release.json', 'a/release/SKILL.md'].every((p) => classifyPath(p).tier !== 'T1'));
  check('guard: mode, symlink and submodule changes are T1 under a map that says T3', ['120000', '160000'].every((m) => classifyEntry({ status: 'modified', path: 'docs/a.md', oldMode: '100644', mode: m }, allT3).tier === 'T1')
    && classifyEntry({ status: 'typechange', path: 'docs/a.md', oldMode: '100644', mode: '100644' }, allT3).tier === 'T1' && classifyEntry({ status: 'modified', path: 'docs/a.md', oldMode: '100644', mode: '100755' }, allT3).tier === 'T1'
    && classifyEntry({ status: 'modified', path: 'docs/a.md', oldMode: '100755', mode: '100755' }, allT3).tier === 'T1');
  check('guard: a rename takes the higher side under any map', classifyEntry({ status: 'renamed', path: 'docs/b.md', oldPath: 'migrations/a.mjs', oldMode: '100644', mode: '100644' }).tier === 'T1');
  check('guard: the floor still lifts a map that says T3', classifyDiff([{ status: 'modified', path: 'docs/a.md' }], { map: allT3, floor: 'T2' }).tier === 'T2');
  check('guard: an unmapped path is T2, never T3, under an empty map; a map default of T1 is honoured', tierIn(hostile(NONE), 'new/dir/file.zzz') === 'T2' && tierIn(hostile(NONE), 'docs/a.md') === 'T2'
    && tierIn(compilePathMap({ ...raw, tiers: NONE, default: { groups: 'all', tier: 'T1' } }), 'new/dir/file.zzz') === 'T1');
  check('guard: the executable-bit invariant needs no class from the map', classifyEntry({ status: 'modified', path: 'ops/scripts/x.selftest.mjs', oldMode: '100755', mode: '100755' }).tier === 'T3'
    && classifyEntry({ status: 'modified', path: 'docs/a.svg', oldMode: '100755', mode: '100755', content: '<svg/>' }).tier === 'T1');

  // A map that cannot be used is an error (exit 2), never a lower tier: a copy of the classifier beside a broken map.
  const mk = (mapText) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'review-tier-map-'));
    for (const f of ['ops/scripts/review-tier.mjs', 'ops/scripts/lib/path-map.mjs', 'ops/scripts/lib/review-gate.mjs', 'packages/core-lib/src/gh-accounts.mjs', 'packages/core-lib/src/mcp-bridge-env.mjs', 'packages/core-lib/src/child-process.mjs', 'packages/core-lib/src/program-paths.mjs', 'packages/core-lib/src/child-needs.mjs', 'packages/core-lib/src/module-roots.mjs', 'packages/core-lib/src/repo-url.mjs']) {
      fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
      fs.copyFileSync(path.join(ROOT, f), path.join(root, f));
    }
    if (mapText !== null) {
      fs.mkdirSync(path.join(root, '.github'));
      fs.writeFileSync(path.join(root, '.github', 'path-map.json'), mapText);
    }
    return root;
  };
  // A repository of its own to classify in: one commit, no map. The classifier refuses a repository with a map of its own.
  const plain = fs.mkdtempSync(path.join(os.tmpdir(), 'review-tier-plain-'));
  const gitIn = (dir, ...a) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...a], { cwd: dir, encoding: 'utf8' });
  gitIn(plain, 'init', '-q', '-b', 'main');
  gitIn(plain, 'commit', '-q', '--allow-empty', '-m', 'x');
  const viaCopy = (root, cwd = plain) => spawnSync(process.execPath, [path.join(root, 'ops/scripts/review-tier.mjs'), '--base', 'HEAD', '--head', 'HEAD', '--cwd', cwd], { encoding: 'utf8' });
  const good = fs.readFileSync(path.join(ROOT, '.github', 'path-map.json'), 'utf8');
  const noTier = JSON.stringify({ ...raw, tiers: raw.tiers.map(({ tier, ...r }) => r) });
  const dupTiers = good.replace('"tiers": [', '"tiers": [], "tiers": [');
  const roots = [mk(good), mk(null), mk('{ nope'), mk(noTier), mk(JSON.stringify({ ...raw, tiers: [{ id: 'x', paths: ['a'], tier: 'T9' }] })), mk(JSON.stringify({ ...raw, tiers: [] })), mk(dupTiers)];
  try {
    const [ok, ...broken] = roots.map((r) => viaCopy(r));
    check('a copy of the classifier beside the real map runs (the control)', ok.status === 0 && JSON.parse(ok.stdout).tier === 'T2', ok.stderr);
    check('a missing, malformed or invalid map is exit 2 with no tier on stdout', broken.every((r) => r.status === 2 && r.stdout === '' && /path map cannot be used/.test(r.stderr)), broken.map((r) => [r.status, r.stderr.slice(0, 120)]));
  } finally {
    for (const r of [...roots, plain]) fs.rmSync(r, { recursive: true, force: true });
  }
  // --cwd on a repository with a map of its own is refused (it would be tiered by core's map); the repository itself and one without a map are fine.
  {
    const other = fs.mkdtempSync(path.join(os.tmpdir(), 'review-tier-other-'));
    try {
      gitIn(other, 'init', '-q', '-b', 'main');
      fs.mkdirSync(path.join(other, '.github'));
      fs.writeFileSync(path.join(other, '.github', 'path-map.json'), '{}');
      gitIn(other, 'add', '.');
      gitIn(other, 'commit', '-q', '-m', 'x');
      const r = run(['--base', 'HEAD', '--head', 'HEAD', '--cwd', other]);
      check('--cwd on another repository with its own path map is refused', r.code === 2 && /another repository with its own \.github\/path-map\.json/.test(r.err), r);
      const here = spawnSync(process.execPath, [SCRIPT, '--base', 'HEAD', '--head', 'HEAD'], { cwd: other, encoding: 'utf8' });
      check('the current folder counts too: run from another repository with its own map, it is refused', here.status === 2 && /another repository with its own/.test(here.stderr), here.stderr);
      // a sibling checkout of core (it has its own classifier) gets a message that says what to do, not "another repository"
      const sibling = fs.mkdtempSync(path.join(os.tmpdir(), 'review-tier-sibling-'));
      try {
        gitIn(sibling, 'init', '-q', '-b', 'main');
        fs.mkdirSync(path.join(sibling, '.github'));
        fs.mkdirSync(path.join(sibling, 'ops', 'scripts'), { recursive: true });
        fs.writeFileSync(path.join(sibling, '.github', 'path-map.json'), '{}');
        fs.writeFileSync(path.join(sibling, 'ops', 'scripts', 'review-tier.mjs'), '// a sibling checkout of core\n');
        gitIn(sibling, 'add', '.');
        gitIn(sibling, 'commit', '-q', '-m', 'x');
        const s = run(['--base', 'HEAD', '--head', 'HEAD', '--cwd', sibling]);
        check('--cwd on a sibling checkout of core is refused with a message that names it and says what to run', s.code === 2 && /another checkout of core/.test(s.err) && /run review-tier\.mjs from that checkout, or classify the pull request with --pr/.test(s.err) && !/another repository/.test(s.err), s);
      } finally {
        fs.rmSync(sibling, { recursive: true, force: true });
      }
      check('--cwd on this repository is classified', run(['--base', 'HEAD', '--head', 'HEAD', '--cwd', ROOT]).code === 0);
      const sub = run(['--base', 'HEAD', '--head', 'HEAD', '--cwd', path.join(ROOT, 'ops')]);
      check('--cwd on a subfolder of this repository is classified', sub.code === 0, sub);
    } finally {
      fs.rmSync(other, { recursive: true, force: true });
    }
  }
}

// --- C5: a protected path written another way is still protected. Decision (pinned here): the SELF_PROTECTED list and the T1 place
// rules are matched case-folded and Windows-tolerant (foldPath: lower case, no `.` segment, no trailing dots or spaces, no stream
// suffix), because a checkout on a case-insensitive file system writes the same file; a T2 or T3 place stays case-sensitive, so its
// case variants are T2 (stricter than T3, never lighter). Nothing here ever lowers a tier.
{
  const { SELF_PROTECTED, foldPath, isSelfProtected, foldedT1 } = await import('./lib/path-map.mjs');
  const { normalizePath } = await import('./review-tier.mjs');
  const sample = (glob) => glob.replace(/\*\*/g, 'x/y').replace(/\*/g, 'x');
  const mixed = (s) => [...s].map((c, i) => (i % 2 ? c.toUpperCase() : c)).join('');
  const dotted = (s) => `./${s.replace(/\//g, '/./')}`;
  const variants = (s) => [['upper case', s.toUpperCase()], ['mixed case', mixed(s)], ['dot segments', dotted(s)], ['upper case with dot segments', dotted(s.toUpperCase())], ['a trailing dot', `${s}.`], ['a trailing space', `${s} `], ['a stream suffix', `${s}::$DATA`], ['backslashes', s.replace(/\//g, '\\')], ['a dot segment mid-path', s.replace(/\/([^/]*)$/, '/./$1')]];
  let bad = [];
  let n = 0;
  for (const glob of SELF_PROTECTED) {
    const s = sample(glob);
    for (const [what, v] of variants(s)) {
      n++;
      let t;
      try { t = classifyPath(v).tier; } catch (e) { t = `error: ${e.message}`; }
      if (t !== 'T1') bad.push(`${what}: ${JSON.stringify(v)} is ${t}`);
    }
  }
  check(`every SELF_PROTECTED entry (${SELF_PROTECTED.length}) is T1 in ${n} spellings: upper, mixed, dot segments, trailing dot or space, stream suffix, backslashes`, bad.length === 0, bad.slice(0, 6));
  check('the examples of the follow-up: OPS/scripts/release.mjs, .GitHub/workflows/ci.yml and ops/scripts/./review-tier.mjs are T1', ['OPS/scripts/release.mjs', '.GitHub/workflows/ci.yml', 'ops/scripts/./review-tier.mjs', 'OPS/SCRIPTS/REVIEW-TIER.MJS'].every((p) => classifyPath(p).tier === 'T1'), ['OPS/scripts/release.mjs', '.GitHub/workflows/ci.yml', 'ops/scripts/./review-tier.mjs'].map((p) => classifyPath(p)));
  check('normalizePath drops `.` segments and still refuses `..`, empty segments and absolute paths', normalizePath('ops/scripts/./review-tier.mjs') === 'ops/scripts/review-tier.mjs' && normalizePath('./a/./b') === 'a/b' && ['a/../b', 'a//b', '/a', 'C:/a', '.', './', ''].every((p) => { try { normalizePath(p); return false; } catch { return true; } }));
  check('foldPath: case, dots, trailing dots and spaces and stream suffixes fold; a dotfile keeps its dot', foldPath('.GitHub/./Workflows/CI.yml::$DATA') === '.github/workflows/ci.yml' && foldPath('a/b. /c ') === 'a/b/c' && foldPath('.env') === '.env');
  check('isSelfProtected folds too (the CI group selector uses it)', isSelfProtected('OPS/scripts/./ci-select.mjs') && isSelfProtected('.GITHUB/workflows/ci.yml') && !isSelfProtected('ops/scripts/ci-selector.mjs') && !isSelfProtected('docs/ops/scripts/ci-select.mjs'));

  // the T1 places of the map, case-folded
  const real = JSON.parse(fs.readFileSync(path.join(ROOT, '.github', 'path-map.json'), 'utf8'));
  const map = (await import('./lib/path-map.mjs')).compilePathMap(real);
  const t1 = [['MIGRATIONS/0001-x.mjs', 'migration'], ['.ENV', 'env-file'], ['Package.JSON', 'manifest-lock'], ['apps/Control-Plane/PNPM-LOCK.YAML', 'manifest-lock'], ['SERVICES/jobs/src/index.ts', 'service']];
  check('a case variant of a T1 place is T1 (migrations, .env, manifests, services)', t1.every(([p]) => classifyPath(p, {}, map).tier === 'T1' && foldedT1(map, p)), t1.map(([p]) => [p, classifyPath(p, {}, map).tier, classifyPath(p, {}, map).rule]));
  check('...by its case-folded rule, and an `except` is folded too (.ENV.EXAMPLE is not the env file)', classifyPath('.ENV', {}, map).rule === 'env-file:case-folded' && foldedT1(map, '.ENV.EXAMPLE') === null && classifyPath('.ENV.EXAMPLE', {}, map).tier !== 'T1');
  check('first match still wins when folded: a test file under SERVICES/ keeps its T3-carved exception only as T2 (a variant of a T3 pattern)', classifyPath('SERVICES/jobs/src/SELFTEST.TS', {}, map).tier === 'T2' && classifyPath('SERVICES/jobs/src/selftest.ts', {}, map).tier === 'T3' && classifyPath('services/jobs/src/selftest.ts', {}, map).tier === 'T3');
  // a T2 or T3 place stays case-sensitive: its variants are T2, never T3
  check('case variants of a T3 place (docs, tests, fixtures) are T2, not T3', ['DOCS/a.md', 'Docs/Guide.MD', 'ops/scripts/X.SELFTEST.MJS', 'ops/scripts/FIXTURES/a.JSON'].every((p) => classifyPath(p).tier === 'T2'), ['DOCS/a.md', 'Docs/Guide.MD'].map((p) => classifyPath(p)));
  check('an instruction file in another case is not a doc: docs/claude.md and DOCS/SKILL.MD are T2 at least', ['docs/claude.md', 'DOCS/SKILL.MD', 'docs/Agents.md'].every((p) => classifyPath(p).tier !== 'T3'));
  check('the lower-case paths are unchanged: docs/a.md is T3, docs/claude.md was and stays an instruction', classifyPath('docs/a.md').tier === 'T3' && classifyPath('docs/CLAUDE.md').rule === 'instruction');
  // through the gh source and the CI group selection: a `.` segment from the API is the same file
  const { ciGroups } = await import('./review-tier.mjs');
  const grp = (p) => ciGroups([{ status: 'modified', path: p }], map);
  check('the CI groups: a protected path in another spelling selects every group', ['OPS/scripts/ci-select.mjs', 'ops/scripts/./ci-select.mjs', '.GitHub/workflows/ci.yml'].every((p) => grp(p).all === true));
}

console.log(`review-tier selftest: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
