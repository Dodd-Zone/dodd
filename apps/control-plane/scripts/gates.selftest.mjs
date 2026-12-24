// @selftest slow
// The dashboard lint gates: each rule must fire on its bad fixture and stay silent on the good one, a gate
// that sees no file must fail, and the real tree must match the suppression files (gates/README.md).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { colouredEdges, inlineEdges } from '../gates/edges.mjs';
import {
  carryRenames, changedLines, check, compare, compareWithBase, countProblems, describeOver, disableComments, edgesIn, lintText,
  policy, prune, rebalance, renamedFiles, runEslint, runStylelint, unstagedRename,
} from '../gates/gates.mjs';
import { loosened, ratchet, resolveBase } from '../gates/ratchet.mjs';

const fixture = (name) => fs.readFileSync(new URL(`../gates/fixtures/${name}`, import.meta.url), 'utf8');
const expected = JSON.parse(fixture('expect.json'));
const rulesOf = (problems) => Object.fromEntries(Object.entries(countProblems(problems)[problems[0]?.file] ?? {}).map(([rule, { count }]) => [rule, count]));

for (const [bad, { as, rules }] of Object.entries(expected)) {
  assert.deepEqual(rulesOf(await lintText(fixture(bad), as)), rules, `${bad} must fail with exactly these rules`);
  assert.deepEqual(await lintText(fixture(bad.replace('bad', 'good')), as), [], `${bad.replace('bad', 'good')} must pass`);
}

// Where the rules differ by place: raw controls belong in components/ui, raw colours in the token files.
assert.deepEqual(await lintText('export const A = () => <button />;', 'apps/control-plane/components/ui/GateFixture.tsx'), []);
for (const tokens of policy.css.tokenFiles) assert.deepEqual(await lintText(':root { --x: #fff; }', tokens), [], `${tokens} may hold raw colours`);

assert.equal(disableComments('// eslint-disable-next-line dodd/raw-button', 'eslint').length, 1);
assert.equal(disableComments('/* eslint-disable */', 'eslint').length, 1);
assert.equal(disableComments('// eslint-disable-line react-hooks/exhaustive-deps -- why', 'eslint').length, 0);
assert.equal(disableComments(fixture('bad.css'), 'stylelint').length, 1);

await assert.rejects(runEslint({ ...policy.code, roots: ['apps/control-plane/gates'] }), /found no files/);
await assert.rejects(runStylelint({ ...policy.css, roots: [...policy.css.roots, 'packages/no-such-package'] }), /found no files/);
assert.throws(() => edgesIn([], []), /found no files/);

const one = { 'a.css': { rule: { count: 1 } } };
const two = { 'a.css': { rule: { count: 2 } } };
assert.equal(compare(two, one).over.length, 1);
assert.equal(compare(one, two).stale.length, 1);
assert.deepEqual(prune(one, two), one);
assert.deepEqual(prune(two, one), one, 'prune never raises a count');
assert.deepEqual(prune(one, {}), {}, 'prune never adds a suppression');

// The over-count message: how far over, what to use, ten places at most, the edited ones first.
const many = Array.from({ length: 14 }, (_, i) => ({ file: 'a.css', rule: 'color-no-hex', line: i + 1, message: 'hex' }));
const described = describeOver('stylelint', { file: 'a.css', rule: 'color-no-hex', count: 14, allowed: 12 }, many, ({ line }) => line === 13);
assert.match(described[0], /2 over \(14 found, 12 suppressed\)\. Use a token/);
assert.equal(described[1], '    line 13 (changed): hex');
assert.equal(described.length, 12, 'ten places and one line for the rest');
assert.equal(described.at(-1), '    ... and 4 more in this file');

// A renamed file keeps its counts; git also says which lines are new.
const counts = { 'old.css': { rule: { count: 2 } } };
assert.deepEqual(carryRenames(counts, [['old.css', 'new.css']]), { 'new.css': { rule: { count: 2 } } });
assert.deepEqual(prune({ 'new.css': { rule: { count: 1 } } }, carryRenames(counts, [['old.css', 'new.css']])), { 'new.css': { rule: { count: 1 } } });

// Every failing branch of check(), on made-up counts.
const found = (file, count) => Array.from({ length: count }, (_, i) => ({ file, rule: 'color-no-hex', line: i + 1, message: 'hex' }));
const allow = (files) => Object.fromEntries(Object.entries(files).map(([file, count]) => [file, { 'color-no-hex': { count } }]));
const bad = 'apps/control-plane/gates/fixtures/bad.css';
const failing = await check({
  results: [['stylelint', { files: [bad], problems: [...found('over.css', 2), ...found('stale.css', 1), ...found('new.css', 1)] }]],
  baselineOf: () => allow({ 'over.css': 1, 'stale.css': 2, 'old.css': 1 }),
  renames: [['old.css', 'new.css']],
  untracked: new Set(),
});
const said = failing.failures.join('\n');
for (const part of [/over\.css: color-no-hex: 1 over/, /stale\.css: color-no-hex: 2 suppressed, only 1 left; merge the latest stage, then run/,
  /old\.css: renamed to new\.css; run/, /bad\.css: line \d+: stylelint-disable cannot switch a gate off/]) assert.match(said, part);
assert.doesNotMatch(said, /new\.css: color-no-hex/, 'a renamed file keeps its counts');
assert.match(unstagedRename(allow({ 'new.css': 1 }), allow({ 'old.css': 1 }), new Set(['new.css']), () => false), /stage it first/);
assert.equal(unstagedRename({}, allow({ 'old.css': 1 }), new Set(['new.css']), () => false), null, 'a deleted file is not a rename');

// prune moves a split file's counts to the new file, and never raises a rule's total.
const before = allow({ 'view.tsx': 12 });
const split = rebalance(allow({ 'view.tsx': 7, 'list.tsx': 5 }), before);
assert.deepEqual(split, { next: allow({ 'list.tsx': 5, 'view.tsx': 7 }), moved: ['5 color-no-hex moved into list.tsx, review'] });
assert.deepEqual(rebalance(allow({ 'view.tsx': 7, 'list.tsx': 6 }), before), { next: allow({ 'view.tsx': 7 }), moved: [] });

const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'dodd-gates-'));
const git = (...args) => execFileSync('git', ['-c', 'user.name=fixture', '-c', 'user.email=fixture', '-c', 'commit.gpgsign=false', ...args], { cwd: repo, stdio: 'ignore' });
try {
  git('init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(repo, 'old.css'), '.a {}\n.b {}\n.c {}\n');
  git('add', 'old.css');
  git('commit', '-q', '-m', 'base');
  git('mv', 'old.css', 'new.css');
  fs.appendFileSync(path.join(repo, 'new.css'), '.d {}\n');
  fs.writeFileSync(path.join(repo, 'added.css'), '.e {}\n');
  assert.deepEqual(renamedFiles(repo), [['old.css', 'new.css']]);
  const isChanged = changedLines(['new.css', 'added.css'], repo);
  assert.ok(isChanged({ file: 'added.css', line: 1 }), 'an untracked file is new as a whole');
  git('add', 'new.css');
  git('commit', '-q', '-m', 'moved');
  const committed = changedLines(['new.css'], repo);
  assert.ok(!committed({ file: 'new.css', line: 1 }), 'without origin/stage the base is HEAD');
  fs.appendFileSync(path.join(repo, 'new.css'), '.f {}\n');
  const edited = changedLines(['new.css'], repo);
  assert.ok(edited({ file: 'new.css', line: 5 }) && !edited({ file: 'new.css', line: 4 }));
} finally {
  fs.rmSync(repo, { recursive: true, force: true });
}

// P1: no bar is allowed, also not on a selected row; the separators are none.
assert.deepEqual(colouredEdges(fixture('good-edges.css'), 'a.css', policy.edges), []);
assert.equal(colouredEdges(fixture('bad-edges.css'), 'a.css', policy.edges).filter((edge) => edge.onRow).length, 9);
// Every stylesheet the linters read, whatever its class names; the old Review pages are the one exception, until they go.
const oldEdges = Object.keys(JSON.parse(fs.readFileSync(new URL('../gates/edges-suppressions.json', import.meta.url), 'utf8')));
assert.deepEqual(oldEdges.filter((file) => file !== 'apps/control-plane/app/styles/review.css'), [], 'no other file may keep a coloured left edge');
assert.equal(inlineEdges('<div style={{ borderLeft: "3px solid var(--warn)" }} />', 'a.tsx').length, 1);
assert.deepEqual(inlineEdges('<div style={{ borderColor: "var(--line)" }} />', 'a.tsx'), []);

// The ratchet, on a small repository: what grows or loosens fails by name, what shrinks passes.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dodd-gates-'));
try {
  const repo = path.join(tmp, 'repo');
  const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).trim();
  const write = (file, value) => {
    fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
    fs.writeFileSync(path.join(repo, file), typeof value === 'string' ? value : JSON.stringify(value));
  };
  const commit = () => {
    git(repo, 'add', '-A');
    git(repo, '-c', 'user.name=t', '-c', 'user.email=fixture', '-c', 'commit.gpgsign=false', 'commit', '-q', '--no-verify', '-m', 't');
    return git(repo, 'rev-parse', 'HEAD');
  };
  const gates = 'apps/control-plane/gates';
  const known = 'apps/control-plane/e2e/known-bugs.json';
  const suppressed = (count) => ({ 'a.css': { 'color-no-hex': { count } } });
  fs.mkdirSync(repo);
  git(repo, 'init', '-q');
  write(`${gates}/policy.json`, policy);
  for (const gate of ['stylelint.gates.mjs', 'eslint.gates.mjs', 'edges.mjs']) write(`${gates}/${gate}`, '');
  for (const tool of ['stylelint', 'eslint', 'edges']) write(`${gates}/${tool}-suppressions.json`, tool === 'stylelint' ? suppressed(2) : {});
  write(known, { B1: 'one', B2: 'two' });
  write(`${gates}/fixtures/expect.json`, { 'bad.css': { as: 'apps/control-plane/app/x.css', rules: { 'color-no-hex': 1 } } });
  write(`${gates}/fixtures/bad.css`, '.dodd-x { color: #000; }');
  const base = commit();
  const against = async (lint = lintText) => (await ratchet({ cwd: repo, base, lint })).failures.join('\n');

  write(`${gates}/stylelint-suppressions.json`, suppressed(1));
  write(known, { B1: 'one' });
  assert.equal(await against(), '', 'shrinking passes');
  write(`${gates}/stylelint-suppressions.json`, suppressed(3));
  write(known, { B1: 'one', B3: 'new' });
  write(`${gates}/policy.json`, { ...policy, code: { ...policy.code, rawElements: ['button'], uiDirs: [...policy.code.uiDirs, 'apps/**'] } });
  const failed = await against(async () => []);
  for (const part of [/stylelint-suppressions\.json: color-no-hex: 2 at the base, 3 now over all files.*a\.css 2 -> 3/, /known-bugs\.json: B3 added/,
    /policy\.json: code\.rawElements: "input" removed/, /policy\.json: code\.uiDirs: "apps\/\*\*" added/, /color-no-hex: the base's bad\.css/]) {
    assert.match(failed, part);
  }
  assert.match(loosened(policy, { ...policy, extra: ['x'] }).join(), /extra: unknown key/);

  // Counts are compared per rule over all files: moved code passes and is noted, real growth fails.
  write(`${gates}/policy.json`, policy);
  write(known, { B1: 'one' });
  const hex = (counts) => Object.fromEntries(Object.entries(counts).map(([file, count]) => [file, { 'color-no-hex': { count } }]));
  const counted = (counts) => write(`${gates}/stylelint-suppressions.json`, hex(counts));
  const compared = async (from) => ratchet({ cwd: repo, base: from, lint: lintText });
  const sheet = Array.from({ length: 12 }, (_, i) => `.dodd-r${i} { color: #000; }`).join('\n');
  write('a.css', sheet);
  counted({ 'a.css': 12 });
  const older = commit();
  counted({ 'a.css': 7, 'b.css': 5 });
  write('b.css', '.dodd-split { color: #000; }');
  let result = await compared(older);
  assert.deepEqual(result.failures, [], 'a split passes');
  assert.ok(result.notes.includes('5 color-no-hex moved into b.css, review'), result.notes.join());
  counted({ 'a.css': 7, 'b.css': 6 });
  result = await compared(older);
  assert.match(result.failures.join(), /color-no-hex: 12 at the base, 13 now over all files.*b\.css 0 -> 6/);
  fs.rmSync(path.join(repo, 'b.css'));
  git(repo, 'mv', 'a.css', 'c.css');
  counted({ 'c.css': 12 });
  result = await compared(older);
  assert.deepEqual(result.failures, [], 'a rename passes');
  assert.ok(!result.notes.some((note) => note.includes('moved into')), 'and is not reported as a move');
  commit();
  write('c.css', '.dodd-new { display: block; color: #000; }');
  counted({ 'c.css': 6 });
  commit();
  result = await compared(older);
  assert.deepEqual(result.failures, [], 'a rename followed by a rewrite passes against the older base, as on a release PR');
  assert.ok(result.notes.includes('6 color-no-hex moved into c.css, review'), result.notes.join());

  // Growth that is right needs a new entry in allowed-growth.json, which counts once.
  const allowed = `${gates}/allowed-growth.json`;
  const entry = { rule: 'color-no-hex', count: 2, reason: 'revert of the page rebuild' };
  const six = git(repo, 'rev-parse', 'HEAD');
  counted({ 'c.css': 8 });
  write(allowed, [entry]);
  result = await compared(six);
  assert.deepEqual(result.failures, []);
  assert.ok(result.notes.includes('allowed growth: color-no-hex +2: revert of the page rebuild'), result.notes.join());
  const withEntry = commit();
  counted({ 'c.css': 10 });
  assert.match((await compared(withEntry)).failures.join(), /8 at the base, 10 now/, 'an entry the base has buys nothing');
  write(allowed, [entry, entry]);
  assert.deepEqual((await compared(withEntry)).failures, [], 'a second, new entry does');
  write(allowed, [entry, { rule: 'color-no-hex', count: 2 }]);
  assert.match((await compared(withEntry)).failures.join(), /needs "rule", a positive whole "count" and a "reason"/);
  counted({ 'c.css': 8 });
  write(allowed, [entry]);

  // A CI checkout is shallow: the base is fetched; a base that does not exist is a failure.
  write(`${gates}/stylelint-suppressions.json`, suppressed(2));
  write('head.txt', 'head');
  commit();
  const shallow = path.join(tmp, 'shallow');
  git(tmp, 'clone', '-q', '--depth=1', pathToFileURL(repo).href, shallow);
  const event = path.join(tmp, 'event.json');
  const onPush = (before) => {
    fs.writeFileSync(event, JSON.stringify({ before, ref: 'refs/heads/stage' }));
    return { GITHUB_ACTIONS: 'true', GITHUB_EVENT_NAME: 'push', GITHUB_EVENT_PATH: event };
  };
  assert.throws(() => git(shallow, 'cat-file', '-e', `${base}^{commit}`), 'the shallow clone starts without the base');
  assert.equal(resolveBase({ cwd: shallow, env: onPush(base) }).sha, base);
  assert.throws(() => resolveBase({ cwd: shallow, env: onPush('1'.repeat(40)) }), /no merge base/);
  assert.throws(() => resolveBase({ cwd: tmp, env: {} }), /no merge base/);
  assert.match((await compareWithBase({ DODD_GATES_BASE: '1'.repeat(40) })).failures.join(), /ratchet: no merge base/);

  // The base choice in CI. A pull_request checkout is the merge of the PR head into the current base.
  const inCI = (name, payload) => {
    fs.writeFileSync(event, JSON.stringify(payload));
    return { GITHUB_ACTIONS: 'true', GITHUB_EVENT_NAME: name, GITHUB_EVENT_PATH: event };
  };
  const main = git(repo, 'rev-parse', '--abbrev-ref', 'HEAD');
  git(repo, 'checkout', '-q', '-b', 'topic');
  write('topic.txt', 'topic');
  const topic = commit();
  git(repo, 'checkout', '-q', main);
  write('moved.txt', 'the base moved after the PR opened');
  const movedBase = commit();
  git(repo, '-c', 'user.name=t', '-c', 'user.email=fixture', '-c', 'commit.gpgsign=false', 'merge', '-q', '--no-ff', '--no-verify', '-m', 'm', 'topic');
  const opened = { pull_request: { head: { sha: topic }, base: { sha: base } } };
  assert.equal(resolveBase({ cwd: repo, env: inCI('pull_request', opened) }).sha, movedBase, 'the first parent of the merge commit');
  git(repo, 'checkout', '-q', 'topic');
  assert.equal(resolveBase({ cwd: repo, env: inCI('pull_request', opened) }).sha, base, 'no merge commit: the base of the event');
  assert.equal(resolveBase({ cwd: repo, env: inCI('merge_group', { merge_group: { base_sha: movedBase } }) }).sha, movedBase);
  assert.throws(() => resolveBase({ cwd: repo, env: inCI('merge_group', { merge_group: {} }) }), /no merge base: the merge group base/);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

const { failures, summary } = await check();
assert.equal(failures.length, 0, `the dashboard breaks a gate:\n${failures.join('\n')}`);
const compared = await compareWithBase();
assert.equal(compared.failures.length, 0, `the ratchet fails:\n${compared.failures.join('\n')}`);
console.log(['gates selftest: ok', ...summary, ...compared.notes].join('\n'));
