#!/usr/bin/env node
// Self-test for lib/review-gate.mjs and the `review` answer of review-tier.mjs --pr: which review a change needs. The rules first, on
// plain values; then the whole command over a fake gh (fixtures/council-gh-stub.mjs). No network.
//
//   node ops/scripts/review-gate.selftest.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { FIXTURE_DATA, TEST_NAME, inSample, notSmall, parseReviewRule, patchRuns } from './lib/review-gate.mjs';
import { foldPath } from './lib/path-map.mjs';
import { classifyPath } from './review-tier.mjs';
import { BASE, MERGE_BASE, RULE_TEXT, b64, world } from './fixtures/council-pr-world.mjs';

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

// --- the rule file
const RULE = JSON.parse(RULE_TEXT);
const rule = parseReviewRule(RULE_TEXT);
check('the rule of this checkout: the agreed limits', rule.small.maxLines === 150 && rule.small.sampleOneIn === 5 && rule.accounts.size === 2, RULE.small);
const refused = (text) => { try { parseReviewRule(text); return false; } catch { return true; } };
const changed = (over, small = {}) => JSON.stringify({ ...RULE, ...over, small: { ...RULE.small, ...small } });
check('control: the rule written again is accepted', !refused(changed({})));
for (const [name, text] of [
  ['no JSON', '{'], ['null', 'null'], ['another schema', changed({ schema: 2 })], ['an unknown key', changed({ more: 1 })], ['an unknown limit', changed({}, { more: 1 })],
  ['no accounts', changed({ accounts: [] })], ['an account without an id', changed({ accounts: [{ login: 'x' }] })], ['an id as text', changed({ accounts: [{ id: '1', login: 'x' }] })],
  ['no line limit', changed({}, { max_lines: undefined })], ['a line limit as text', changed({}, { max_lines: '150' })], ['a line limit of zero', changed({}, { max_lines: 0 })],
  ['no list of what is never small', changed({}, { never: [] })], ['a glob that does not close', changed({}, { never: ['a{b'] })], ['a repeated key', RULE_TEXT.replace('"schema": 1', '"schema": 1, "schema": 1')],
]) check(`a rule that cannot be used is refused: ${name}`, refused(text));

// --- a small change, and everything that keeps a change from being one
const add = (...lines) => `@@ -1,1 +1,${lines.length + 1} @@\n context\n${lines.map((l) => `+${l}`).join('\n')}`;
const file = (p, patch, over = {}) => ({ path: p, class: 'code', tier: 'T2', status: 'modified', changes: patch.split('\n').filter((l) => /^[+-]/.test(l)).length, patch, ...over });
const code = (n = 1) => file('packages/x/src/a.ts', add(...Array.from({ length: n }, (_, i) => `const a${i} = ${i};`)));
const test = (patch = add("check('a new case', add(1, 2) === 3);"), over = {}) => file('packages/x/src/a.selftest.ts', patch, { class: 'test', tier: 'T3', ...over });
const doc = (patch = add('A line.'), over = {}) => file('docs/a.md', patch, { class: 'docs', tier: 'T3', ...over });
const why = (...files) => notSmall({ files, limits: rule.small, patches: () => new Map(files.map((f) => [f.path, f.patch])) });
const small = (name, ...files) => check(`small: ${name}`, why(...files) === null, why(...files));
const not = (name, re, ...files) => check(`not small: ${name}`, re.test(why(...files) ?? 'small'), why(...files));

small('code with a new check in a test', code(), test());
small('exactly 150 lines', code(149), test());
not('one line more', /151 changed lines/, code(150), test());
not('151 lines of documentation', /151 changed lines/, doc(add(...Array(151).fill('x'))));
small('only documentation', doc());
small('only a test that gets a case', test());
small('only CSS', file('a.css', add('.a { color: red }'), { class: 'css', tier: 'T3' }));
small('a removed file and a test', file('packages/x/src/old.ts', '@@ -1,2 +0,0 @@\n-a;\n-b;', { status: 'removed' }), test());
not('code without a test', /without a new check/, code());
not('code with a test that only gets an empty line', /without a new check/, code(), test(add('')));
not('code with a test that only gets a comment', /without a new check/, code(), test(add('// covered')));
not('code with new test data only', /without a new check/, code(), file('ops/fixtures/a.json', add('{}'), { class: 'test', tier: 'T3', status: 'added' }));
not('no files', /no changed files/);
not('a T1 file', /is T1/, code(), test(), file('package.json', add('x'), { tier: 'T1' }));
not('instructions for agents', /instructions/, file('CLAUDE.md', add('Do this.'), { class: 'instruction' }), test());
for (const p of ['apps/control-plane/e2e/known-bugs.json', 'apps/control-plane/e2e/run.mjs', 'apps/control-plane/gates/policy.json', 'apps/control-plane/gates/eslint-suppressions.json', 'ops/scripts/ci-parallel-packages.mjs', 'ops/scripts/lib/parallel-runner.mjs', 'packages/activation/src/testkit.mjs', 'ops/scripts/fixtures/run.mjs', 'ops/scripts/changelog-check.mjs', 'packages/ui/tsconfig.json', '.gitattributes', 'apps/control-plane/.gitignore', 'OPS/scripts/CI-parallel-packages.mjs',
  'ops/scripts/ensure-native.mjs', 'ops/scripts/new/tool.mjs', 'packages/core-lib/src/gh-accounts.mjs', 'packages/core-lib/package.json', 'modules/updates/dodd.module.yaml', 'apps/control-plane/postcss.config.mjs', '.vscode/tasks.json', 'packages/x/.config/a.json', 'plugins/dodd/commands/x.md', 'plugins/dodd/skills/ship/references/x.md', 'modules/x/prompts/a.md', 'plugins/dodd/agents/a.md',
  'apps/control-plane/app/foo/route.ts', 'apps/control-plane/app/foo/Route.tsx', 'apps/control-plane/proxy.ts', 'apps/control-plane/middleware.ts']) {
  not(`${p}, where every change gets a review`, /every change gets a review/, file(p, add('x')), test());
}
not('a file moved out of a place where every change gets a review', /every change gets a review/, file('ops/x.mjs', add('x'), { from: 'apps/control-plane/gates/x.mjs', status: 'renamed' }), test());
small('a file whose name only looks like one of these', file('packages/x/src/routes.ts', add('x();')), file('packages/x/src/proxy-list.ts', add('x();')), test());
small('a changelog fragment whose name has a word of that list', file('changelog/unreleased/2026-01-01-steady-timing-checks.md', add('x'), { class: 'doc', tier: 'T3' }));
check('...but the tests themselves are not held there', RULE.small.never.length > 0 && why(file('apps/control-plane/e2e/specs/01-a.spec.mjs', add("await expect(page).toBe(1);"), { class: 'test', tier: 'T3' })) === null);

// lines that cannot be counted or read
not('a binary file (no patch)', /cannot be read/, { ...doc(), path: 'docs/a.png', patch: undefined, changes: 0 });
not('a file whose patch is cut', /cannot be counted/, { ...doc(), changes: 7 });
not('a file with no changed line', /cannot be counted/, { ...doc(' context'), changes: 0 });
not('a count that is not a number', /not known/, { ...doc(), changes: undefined });
not('a negative count', /not known/, { ...doc(), changes: -200 }, code(200), test());
not('one very long line', /longer than 1000/, code(), file('packages/x/src/b.ts', add('x'.repeat(1001))), test());

// a weaker test
const over = (removed, added) => `@@ -1,2 +1,2 @@\n context\n-${removed}\n+${added}`;
not('a removed test', /removed or moved/, code(), test('@@ -1,1 +0,0 @@\n-check(1);', { status: 'removed' }));
not('a renamed test', /removed or moved/, test(add('check(1);'), { from: 'packages/x/src/b.selftest.ts', status: 'renamed' }));
not('a test renamed to something that is not run', /removed or moved/, file('packages/x/src/a.old.ts', add('check(1);'), { from: 'packages/x/src/a.selftest.ts', status: 'renamed' }), test());
not('a removed line in a test', /loses or changes/, test('@@ -1,2 +1,1 @@\n context\n-check(1);'));
not('a changed expectation', /loses or changes/, code(), test(over('check(a === 1);', 'check(a === 2);')));
not('a changed expectation, though another place only adds', /loses or changes/, test(`${add('check(1);')}\n${over('a;', 'b;')}`));
not('changed test data', /data of a test changes/, code(), test(), file('ops/fixtures/a.json', add('{}'), { class: 'test', tier: 'T3' }));
not('removed test data', /removed or moved/, test(), file('ops/fixtures/a.json', '@@ -1,1 +0,0 @@\n-{}', { class: 'test', tier: 'T3', status: 'removed' }));
for (const line of ["test.skip('x', () => {});", "it.only('x', () => {});", "test('x', { skip: true }, () => {});", "xit('x', () => {});", "test.todo('x');", 'describe.skipIf(win)(1);']) {
  not(`a test that is switched off: ${line}`, /switch a test off/, code(), test(add(line)));
  not(`a NEW test that is switched off: ${line}`, /switch a test off/, code(), test(add(line), { status: 'added' }));
}
for (const [name, ...lines] of [
  ['an early end', 'process.exit(0);'], ['an early end, with its name as a text', "process['exit'](0);"], ['an early end, with a question mark', 'process?.exit(0);'], ['an exit code', 'process.exitCode = 0;'], ['an abort', 'process.abort();'], ['a kill', 'process.kill(process.pid);'],
  ['a return', 'return;'], ['a return with a value', 'return null;'], ['a return on a condition', 'if (process.env.CI) return true;'], ['a continue', 'if (win) continue;'], ['a break', 'break;'], ['a throw', "throw new Error('x');"],
  ['a word in a text', "test['skip']('x', () => {});"], ['an option as a text', "test('x', { \"skip\": true }, () => {});"], ['another case', "check('ONLY this', true);"], ['a word in a comment', '// check(1); return'],
  ['a reset count', 'failed = 0;'], ['a reset count without spaces', 'fail=0;'], ['a lowered count', 'failed--;'], ['a raised count', 'passed++;'], ['a changed count', 'failed -= 1;'], ['a default', 'failed &&= 0;'], ['a changed expectation', 'expected = actual;'], ['an emptied list', 'cases.length = 0;'],
  ['another check', 'check = () => {};'], ['another assert', 'assert.equal = () => {};'], ['an environment', "process.env.X = '1';"], ['an assignment behind a declaration', 'const a = 1; failed = 0;'], ['an assignment inside a declaration', 'const a = (failed = 0);'], ['an assignment behind an empty declaration', 'let a; failed = 0;'], ['half an assignment', 'failed', '= 0;'], ['several at once', '[failed, passed] = [0, 9];'],
  ['the start of a comment', '/*'], ['the end of a comment', '*/;'], ['a whole comment', '/* words */'], ['a line that goes on from a comment or a factor', ' * 0;'],
  ['a line end inside a line', '// a\rcheck(1);'], ['another line end inside a line', '// a\u2028check(1);'], ['one more argument', "'x', true,"], ['a second half', '|| true;'],
  ['a condition around the next line', 'if (false)'], ['an opened block', 'if (win) {'], ['a closed block', '}'], ['a closed and opened block', '}', 'if (win) {'], ['half an expression', 'win ||'], ['an else', '} else'], ['an open text', 'const t = `;'], ['an open call', 'try {', 'run(;', '}'],
]) not(`added lines that can change the test around them: ${name}`, /change the test around them/, code(), test(add(...lines)));
small('a line that Windows ends', code(), test(add("check('x', a === 2);\r")));
small('declarations and comparisons', code(), test(add('const a = b === c;', "const { d, e } = f('a <= b');", 'let g: Map<string, number> = new Map();', 'check("x", (h) => h >= 2 && h !== 3);')));
// what a real change added to a test of the dashboard: one line at its imports, and a block with drawings in texts and expressions
{
  const real = [
    '  // The logo: a platinum ring under an emerald macron with square ends, never one colour. The menu and the tab icon draw exactly this.',
    '  const drawing = (ring: string, macron: string) =>',
    '    `<circle cx="48" cy="54" r="25" stroke="${ring}" stroke-width="10"/><line x1="35.5" y1="14" x2="60.5" y2="14" stroke="${macron}" stroke-width="8" stroke-linecap="square"/></svg>`;',
    '  const plain = (svg: string) => svg.replace(/><\\/(circle|line|rect)>/g, "/>").replace(/>\\s+</g, "><").trim();',
    '  const mark = plain(m.match(/<svg class="dodd-mark"[\\s\\S]*?<\\/svg>/)?.[0] ?? "");',
    '  assert.match(mark, /^<svg [^>]*viewBox="0 0 96 96"/);',
    '  assert.equal(mark.slice(mark.indexOf(">") + 1), drawing("var(--brand-color-primary)", "var(--brand-color-accent)"));',
    '  const icon = plain(readFileSync(new URL("../app/icon.svg", import.meta.url), "utf8"));',
    '  assert.match(icon, /^<svg [^>]*viewBox="0 0 96 96"/);',
    '  assert.equal(icon.slice(icon.indexOf(">") + 1), `<rect width="96" height="96" rx="14" fill="#151c1e"/>${drawing("#dfeae8", "#42dda0")}`);',
  ];
  small('a real block with drawings', test(`${add('import { readFileSync } from "node:fs";')}\n${add(...real)}`));
}
small('a whole new block in a test', code(), test(add('{', '  const a = [1, 2];', "  check('two', a.length === 2); // both", '}')));
small('a new test file that ends its process', code(), test(add('let failed = 0;', 'process.exit(failed ? 1 : 0);'), { status: 'added' }));
check('patchRuns: every place that changed is a run of its own; the note about the last newline is no line', JSON.stringify(patchRuns('@@ -1 +1 @@\n-a\n\\ No newline at end of file\n+b\n c\n+d')) === JSON.stringify([{ added: ['b'], removed: ['a'] }, { added: ['d'], removed: [] }]));
check('test names and test data', TEST_NAME.test('a/selftest.ts') && !TEST_NAME.test('tests/helper.mjs') && FIXTURE_DATA.test('fixtures/a/b.json') && !FIXTURE_DATA.test('fixtures/a.mjs'));

// --- the sample: about one in five, and always the same answer for a commit
{
  const shas = Array.from({ length: 2000 }, (_, i) => (i * 2654435761 % 2 ** 32).toString(16).padStart(8, '0') + '0'.repeat(32));
  const n = shas.filter((s) => inSample(s, 5)).length;
  check('the sample is about one in five', n > 300 && n < 500, n);
  check('one in one is every change', shas.every((s) => inSample(s, 1)));
}

// --- the whole command
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'review-gate-selftest-'));
process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));
const stateFile = path.join(tmp, 'state.json');
const HEAD = 'a'.repeat(40);
const env = { ...process.env, DODD_GH_BIN: path.join(HERE, 'fixtures', 'council-gh-stub.mjs'), STUB_STATE: stateFile, DODD_REVIEW_TIER_FLOOR: '', DODD_GH_ACCOUNTS: '', GH_TOKEN: 'fake' };
const SMALL = [{ filename: 'packages/x/src/a.ts', status: 'modified', patch: add('const a = 1;') }, { filename: 'packages/x/src/a.selftest.ts', status: 'modified', patch: add('check(a === 1);') }];
const ask = ({ pr = {}, history, extra = {}, env: more = {}, args = [], ...o } = {}) => {
  const w = world({ head: HEAD, files: SMALL, ...o });
  fs.writeFileSync(stateFile, JSON.stringify({ prs: { 7: { ...w.pr, baseSha: BASE, ...pr } }, posts: [], statuses: {}, history, refs: extra.refs, canned: { ...w.canned, ...extra.canned } }));
  const r = spawnSync(process.execPath, [path.join(HERE, 'review-tier.mjs'), '--pr', '7', '--repo', 'o/r', ...args], { encoding: 'utf8', env: { ...env, ...more } });
  const calls = JSON.parse(fs.readFileSync(stateFile, 'utf8')).calls ?? [];
  return { code: r.status, out: r.stdout, err: r.stderr, review: r.status === 0 ? JSON.parse(r.stdout).review : null, calls };
};
const needs = (name, needed, re, o) => {
  const r = ask(o);
  check(`${name}: ${needed}`, r.review?.needed === needed && re.test(r.review.reasons.join(' ')), r);
  return r;
};
const T2 = [{ filename: 'packages/x/src/a.ts', status: 'modified', patch: add('const a = 1;') }];
const ruleAt = (sha) => `repos/o/r/contents/.github/review-rule.json?ref=${sha}`;
needs('a small change', 'none', /small change/);
needs('a normal change', 'one', /without a new check/, { files: T2 });
let r = needs('a T1 file', 'full', /self-protected/, { files: [{ filename: '.github/workflows/ci.yml', status: 'modified' }] });
check('a T1 change needs no more reads', !r.calls.some((c) => c.includes('review-rule')), r.calls);
for (const f of ['.github/path-map.json', '.github/review-rule.json', 'ops/scripts/review-tier.mjs', 'ops/scripts/lib/review-gate.mjs', 'ops/scripts/lib/path-map.mjs', 'ops/scripts/council-small.mjs']) {
  needs(`a change of ${f}`, 'full', /self-protected/, { files: [...SMALL, { filename: f, status: 'modified', patch: add('x') }] });
}

// the rule of the base commit decides, never the one of the head
r = needs('a head with a softer rule of its own', 'one', /limit|at most 1\)/, { rule: changed({}, { max_lines: 1 }), extra: { canned: { [ruleAt(HEAD)]: { type: 'file', encoding: 'base64', content: b64(RULE_TEXT) } } } });
check('the rule is read at the base commit only', r.calls.filter((c) => c.includes('review-rule')).join() === ruleAt(BASE), r.calls);
needs('a base commit without the rule', 'full', /has no .*review-rule/, { extra: { canned: { [ruleAt(BASE)]: { fail: 'gh: Not Found (HTTP 404)' } } } });
for (const [name, text] of [['no JSON', '{'], ['another schema', changed({ schema: 2 })], ['an unknown key', changed({ more: 1 })]]) needs(`a rule that is ${name}`, 'full', /cannot be used/, { rule: text });
needs('a rule that is a symlink', 'full', /cannot be used/, { extra: { canned: { [ruleAt(BASE)]: { type: 'symlink', encoding: 'base64', content: b64('x') } } } });
for (const [name, o] of [
  ['the rule', { extra: { canned: { [ruleAt(BASE)]: { fail: 'HTTP 502: bad gateway' } } } }],
  ['the history', { env: { STUB_FAIL: 'graphql' } }],
  ['a history of another head', { history: { headRefOid: 'e'.repeat(40) } }],
]) {
  r = ask(o);
  check(`no answer when this cannot be read: ${name}`, r.code === 2 && r.out === '', r);
}

// who wrote it
const OUTSIDE = /not come from our own accounts/;
needs('a pull request from a fork', 'full', OUTSIDE, { pr: { headRepo: 'someone/r' } });
needs('a pull request by somebody else', 'full', OUTSIDE, { pr: { author: 42 } });
needs('a normal change by somebody else', 'full', OUTSIDE, { files: T2, pr: { author: 42 } });
needs('documentation by somebody else', 'full', OUTSIDE, { files: [{ filename: 'docs/a.md', status: 'modified', patch: add('x') }], pr: { author: 42 } });
needs('a commit by somebody else', 'one', /commit that is not from our own accounts/, { history: { authors: [53573740, 42] } });
needs('a commit without an account', 'one', /commit that is not from our own accounts/, { history: { authors: [null] } });
needs('a pull request with a rewritten branch', 'one', /its branch was rewritten/, { history: { moves: 1 } });
for (const text of ['FIX pr=7 base=stage@x', 'HOLD pr=7 base=stage@x', 'PASS T2 one review scores 9 pr=7 base=stage@x', 'small change, no review needed. pr=7']) {
  needs(`an earlier commit with the council status "${text.slice(0, 20)}"`, 'one', /already looked at one of its commits/, { history: { authors: [53573740, 53573740], verdicts: [text, null] } });
}
needs('an earlier commit that was a small change', 'none', /small change/, { history: { authors: [53573740, 53573740], verdicts: [`small change, no review needed pr=7 base=stage@${BASE}`, null] } });
needs('more commits than one page', 'one', /too many commits/, { history: { commits: 101 } });

// no splitting: a stacked pull request counts with what is below it
needs('a pull request that was stacked before', 'one', /stacked on another/, { history: { moves: 1 } });
{
  const STAGE = 'd'.repeat(40);
  const tree = (files) => ({ truncated: false, tree: Object.entries(files).map(([p, sha]) => ({ path: p, mode: '100644', type: 'blob', sha: sha.repeat(40), size: 1 })) });
  const stack = (below) => {
    const w = world({ head: HEAD, files: SMALL });
    const contents = (p) => w.canned[`repos/o/r/contents/${p}?ref=${BASE}`];
    return { pr: { base: 'feat/lower' }, extra: { refs: { 'heads/stage': STAGE }, canned: {
      [`repos/o/r/compare/${STAGE}...${HEAD}`]: { merge_base_commit: { sha: 'f'.repeat(40) } },
      [`repos/o/r/git/trees/${'f'.repeat(40)}`]: tree({ 'docs/a.md': '1' }),
      [`repos/o/r/git/trees/${HEAD}`]: { truncated: false, tree: [...w.canned[`repos/o/r/git/trees/${HEAD}`].tree, ...tree(below).tree] },
      [`repos/o/r/git/trees/${MERGE_BASE}`]: { truncated: false, tree: [...w.canned[`repos/o/r/git/trees/${MERGE_BASE}`].tree, ...tree(below).tree] },
      [`repos/o/r/contents/.github/path-map.json?ref=${STAGE}`]: contents('.github/path-map.json'),
      [ruleAt(STAGE)]: contents('.github/review-rule.json'),
    } } };
  };
  needs('stacked on a normal change', 'one', /goes into feat\/lower/, stack({ 'packages/y/src/b.ts': '2' }));
  needs('stacked on a T1 change', 'full', /counts with what is below it: services\/jobs\/x\.ts/, stack({ 'services/jobs/x.ts': '2' }));
}

// the way back: a floor ends the small changes
needs('a floor of T2', 'one', /floor T2/, { env: { DODD_REVIEW_TIER_FLOOR: 'T2' } });
needs('a floor of T1', 'full', /floor T1/, { args: ['--floor', 'T1'] });

// the level alone: nothing is read for the review, so nothing of it can fail
{
  const asked = (x) => x.calls.filter((c) => c === 'history' || c.includes('review-rule') || /\/pulls\/7\/files/.test(c)).length;
  const whole = ask();
  const level = ask({ args: ['--level-only'], env: { STUB_FAIL: 'graphql' }, extra: { canned: { [ruleAt(BASE)]: { fail: 'HTTP 502: bad gateway' } } } });
  const { review, ...same } = JSON.parse(whole.out);
  check('--level-only answers the same level and CI groups, without a review', level.code === 0 && review.needed === 'none' && JSON.stringify(JSON.parse(level.out)) === JSON.stringify(same), level);
  check('--level-only reads the list of files and nothing for the review', asked(whole) === 4 && asked(level) === 1, { whole: whole.calls, level: level.calls });
}

// every file that the scripts of the gates and of CI load is T1 or a place where every change gets a review
{
  const root = path.join(HERE, '..', '..');
  const seen = new Set();
  const walk = (p) => {
    if (seen.has(p)) return;
    seen.add(p);
    for (const [, target] of fs.readFileSync(path.join(root, p), 'utf8').matchAll(/(?:\bfrom|\bimport\(?)\s*['"](\.{1,2}\/[^'"]+)['"]/g)) {
      const next = path.posix.join(path.posix.dirname(p), target);
      if (fs.existsSync(path.join(root, next))) walk(next);
    }
  };
  for (const f of fs.readdirSync(HERE)) if (/^(?:council-.*|ci-.*|review-tier|evidence|leak-scan)\.mjs$/.test(f) && !TEST_NAME.test(f)) walk(`ops/scripts/${f}`);
  const free = [...seen].filter((p) => classifyPath(p).tier !== 'T1' && !rule.small.never.some((re) => re.test(foldPath(p))));
  check('every file that a script of the gates or of CI loads gets a review', seen.size > 30 && seen.has('packages/core-lib/src/gh-accounts.mjs') && !free.length, { files: seen.size, free });
}

// a local diff does not say who wrote it
{
  const local = spawnSync(process.execPath, [path.join(HERE, 'review-tier.mjs'), '--base', 'HEAD', '--head', 'HEAD'], { cwd: HERE, encoding: 'utf8', env });
  check('a local diff gets no answer', JSON.parse(local.stdout).review.needed === null, local);
}

console.log(`review-gate selftest: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
