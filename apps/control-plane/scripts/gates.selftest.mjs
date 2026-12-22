// The dashboard lint gates: each rule must fire on its bad fixture and stay silent on the good one, a gate
// that sees no file must fail, and the real tree must match the suppression files (gates/README.md).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  carryRenames, changedLines, check, compare, countProblems, describeOver, disableComments, lintText, policy, prune,
  renamedFiles, runEslint, runStylelint, unstagedRename,
} from '../gates/gates.mjs';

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

const { failures, summary } = await check();
assert.equal(failures.length, 0, `the dashboard breaks a gate:\n${failures.join('\n')}`);
console.log(`gates selftest: ok\n${summary.join('\n')}`);
